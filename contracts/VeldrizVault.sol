// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title VeldrizVault
/// @notice Holds native QOR and executes single-use payments with signer approvals
///         bound to a Veldriz decision and evidence snapshot.
/// @dev Evidence freshness is checked by the trusted decision signer off-chain.
///      Changing evidence requires revoking the old decision and issuing a new approval.
contract VeldrizVault {
    error Unauthorized();
    error InvalidAddress();
    error InvalidApproval();
    error InvalidSignature();
    error Expired();
    error AlreadyUsed();
    error Revoked();
    error Paused();
    error DestinationNotAllowed();
    error AmountLimitExceeded();
    error TransferFailed();

    bytes32 private constant APPROVAL_TYPEHASH = keccak256(
        "Approval(bytes32 decisionId,bytes32 evidenceHash,address recipient,uint256 amount,uint256 deadline,uint256 policyVersion)"
    );
    // secp256k1n / 2; rejects malleable signatures.
    uint256 private constant HALF_ORDER = 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0;

    address public owner;
    address public decisionSigner;
    uint256 public maxPayment;
    uint256 public policyVersion = 1;
    bool public paused;
    bytes32 public immutable DOMAIN_SEPARATOR;

    mapping(address => bool) public allowedDestination;
    mapping(bytes32 => bool) public usedDecision;
    mapping(bytes32 => bool) public revokedDecision;

    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    event DecisionSignerChanged(address indexed previousSigner, address indexed newSigner);
    event DestinationPermissionChanged(address indexed destination, bool allowed);
    event PolicyChanged(uint256 maxPayment, uint256 policyVersion);
    event PauseChanged(bool paused);
    event DecisionRevoked(bytes32 indexed decisionId);
    event PaymentExecuted(bytes32 indexed decisionId, bytes32 indexed evidenceHash, address indexed recipient, uint256 amount, address executor);

    modifier onlyOwner() {
        if (msg.sender != owner) revert Unauthorized();
        _;
    }

    constructor(address initialSigner, uint256 initialMaxPayment) {
        if (initialSigner == address(0)) revert InvalidAddress();
        owner = msg.sender;
        decisionSigner = initialSigner;
        maxPayment = initialMaxPayment;
        DOMAIN_SEPARATOR = keccak256(abi.encode(
            keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
            keccak256("VeldrizVault"),
            keccak256("1"),
            block.chainid,
            address(this)
        ));
        emit OwnershipTransferred(address(0), msg.sender);
        emit DecisionSignerChanged(address(0), initialSigner);
        emit PolicyChanged(initialMaxPayment, policyVersion);
    }

    receive() external payable {}

    function setDecisionSigner(address newSigner) external onlyOwner {
        if (newSigner == address(0)) revert InvalidAddress();
        address previous = decisionSigner;
        decisionSigner = newSigner;
        policyVersion++;
        emit DecisionSignerChanged(previous, newSigner);
        emit PolicyChanged(maxPayment, policyVersion);
    }

    function setAllowedDestination(address destination, bool allowed) external onlyOwner {
        if (destination == address(0)) revert InvalidAddress();
        allowedDestination[destination] = allowed;
        policyVersion++;
        emit DestinationPermissionChanged(destination, allowed);
        emit PolicyChanged(maxPayment, policyVersion);
    }

    function setMaxPayment(uint256 newMaxPayment) external onlyOwner {
        maxPayment = newMaxPayment;
        policyVersion++;
        emit PolicyChanged(newMaxPayment, policyVersion);
    }

    function setPaused(bool value) external onlyOwner {
        paused = value;
        emit PauseChanged(value);
    }

    function revokeDecision(bytes32 decisionId) external {
        if (msg.sender != owner && msg.sender != decisionSigner) revert Unauthorized();
        if (usedDecision[decisionId]) revert AlreadyUsed();
        revokedDecision[decisionId] = true;
        emit DecisionRevoked(decisionId);
    }

    function executePayment(
        bytes32 decisionId,
        bytes32 evidenceHash,
        address payable recipient,
        uint256 amount,
        uint256 deadline,
        uint256 approvedPolicyVersion,
        bytes calldata signature
    ) external {
        if (paused) revert Paused();
        if (decisionId == bytes32(0) || evidenceHash == bytes32(0) || recipient == address(0) || amount == 0) revert InvalidApproval();
        if (block.timestamp > deadline) revert Expired();
        if (usedDecision[decisionId]) revert AlreadyUsed();
        if (revokedDecision[decisionId]) revert Revoked();
        if (!allowedDestination[recipient]) revert DestinationNotAllowed();
        if (amount > maxPayment) revert AmountLimitExceeded();
        if (approvedPolicyVersion != policyVersion) revert InvalidApproval();
        if (_recover(_digest(decisionId, evidenceHash, recipient, amount, deadline, approvedPolicyVersion), signature) != decisionSigner) revert InvalidSignature();

        // Mark consumed before the external call; a failed transfer reverts this write too.
        usedDecision[decisionId] = true;
        (bool success,) = recipient.call{value: amount}("");
        if (!success) revert TransferFailed();
        emit PaymentExecuted(decisionId, evidenceHash, recipient, amount, msg.sender);
    }

    function approvalDigest(
        bytes32 decisionId,
        bytes32 evidenceHash,
        address recipient,
        uint256 amount,
        uint256 deadline,
        uint256 approvedPolicyVersion
    ) external view returns (bytes32) {
        return _digest(decisionId, evidenceHash, recipient, amount, deadline, approvedPolicyVersion);
    }

    function _digest(bytes32 decisionId, bytes32 evidenceHash, address recipient, uint256 amount, uint256 deadline, uint256 approvedPolicyVersion) private view returns (bytes32) {
        bytes32 structHash = keccak256(abi.encode(APPROVAL_TYPEHASH, decisionId, evidenceHash, recipient, amount, deadline, approvedPolicyVersion));
        return keccak256(abi.encodePacked("\x19\x01", DOMAIN_SEPARATOR, structHash));
    }

    function _recover(bytes32 digest, bytes calldata signature) private pure returns (address signer) {
        if (signature.length != 65) revert InvalidSignature();
        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly {
            r := calldataload(signature.offset)
            s := calldataload(add(signature.offset, 32))
            v := byte(0, calldataload(add(signature.offset, 64)))
        }
        if (uint256(s) > HALF_ORDER || (v != 27 && v != 28)) revert InvalidSignature();
        signer = ecrecover(digest, v, r, s);
        if (signer == address(0)) revert InvalidSignature();
    }
}
