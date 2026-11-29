export const VELDRIZ_VAULT_ABI = [
  'function owner() view returns (address)',
  'function decisionSigner() view returns (address)',
  'function maxPayment() view returns (uint256)',
  'function policyVersion() view returns (uint256)',
  'function paused() view returns (bool)',
  'function allowedDestination(address) view returns (bool)',
  'function usedDecision(bytes32) view returns (bool)',
  'function revokedDecision(bytes32) view returns (bool)',
  'function executePayment(bytes32 decisionId, bytes32 evidenceHash, address payable recipient, uint256 amount, uint256 deadline, uint256 approvedPolicyVersion, bytes signature)',
  'function setAllowedDestination(address destination, bool allowed)',
  'event PaymentExecuted(bytes32 indexed decisionId, bytes32 indexed evidenceHash, address indexed recipient, uint256 amount, address executor)',
];
