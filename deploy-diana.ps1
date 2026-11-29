$ErrorActionPreference = 'Stop'

$rpcUrl = if ($env:QORECHAIN_RPC_URL) { $env:QORECHAIN_RPC_URL } else { 'https://evm-testnet.qore.host' }
$signer = '0xb21e3efFc96e0F7cF3D216E8993b6Bb5f2E195F4' # derived from qor1kg0ral7fdc8heu7jzm5fjwmtkhewr905l227s6
$maxPaymentWei = '10000000000000000' # 0.01 QOR at 18 decimals

if (-not (Get-Command forge -ErrorAction SilentlyContinue)) {
    throw 'Foundry is not installed or forge is not on PATH. Install Foundry, reopen PowerShell, and run forge --version.'
}

$chainIdHex = (Invoke-RestMethod -Method Post -Uri $rpcUrl -ContentType 'application/json' -Body '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}').result
if ([Convert]::ToInt64($chainIdHex.Substring(2), 16) -ne 9800) {
    throw "RPC $rpcUrl returned chain ID $chainIdHex; expected Diana chain ID 9800."
}

forge build
if ($LASTEXITCODE -ne 0) { throw 'forge build failed.' }

$secureKey = Read-Host 'Enter the dedicated Diana testnet deployer private key (input is hidden)' -AsSecureString
$keyPtr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureKey)
try {
    $deployerKey = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($keyPtr)
    forge create 'contracts/VeldrizVault.sol:VeldrizVault' --rpc-url $rpcUrl --chain 9800 --private-key $deployerKey --constructor-args $signer $maxPaymentWei --broadcast
    if ($LASTEXITCODE -ne 0) { throw 'Deployment failed. Confirm the account is funded and its QoreX EVM authorization window is open.' }
}
finally {
    if ($keyPtr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($keyPtr) }
    $deployerKey = $null
    $secureKey.Dispose()
}
