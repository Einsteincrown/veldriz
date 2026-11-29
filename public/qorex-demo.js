const chainId = 'qorechain-diana';
const $ = (id) => document.getElementById(id);
let address;

function varint(number) { const out=[]; let n=BigInt(number); while(n>127n){out.push(Number(n&127n)|128);n>>=7n;} out.push(Number(n)); return out; }
function bytes(value) { return [...new TextEncoder().encode(value)]; }
function field(tag, value) { return [...varint(tag*8+2),...varint(value.length),...value]; }
function encodeCoin(denom, amount) { return [...field(1,bytes(denom)),...field(2,bytes(amount))]; }
function encodeMsgSend(from,to,amount) { return [...field(1,bytes(from)),...field(2,bytes(to)),...field(3,encodeCoin('uqor',amount))]; }
function setStatus(message) { $('status').textContent=message; }

$('connect').addEventListener('click', async () => {
  try {
    const native=window.qorex?.native;
    if (!native || typeof native.enable!=='function') throw new Error('QoreX was not detected. Open this page in the QoreX dApp browser or install its browser extension.');
    await native.enable(chainId);
    const key=await native.getKey(chainId);
    address=key.bech32Address;
    $('wallet').textContent=`Connected: ${address}`;
    $('send-button').disabled=false;
    setStatus('Connected. Confirm QoreX is set to Diana testnet before sending.');
  } catch(error) { setStatus(error.message || String(error)); }
});

$('send').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    const native=window.qorex?.native;
    if (!address || !native) throw new Error('Connect QoreX first.');
    if (native.capabilities && !native.capabilities.includes('signAndBroadcast') && typeof native.signArbitrary !== 'function') throw new Error('Update QoreX to a version supporting native hybrid transactions.');
    const form=new FormData(event.currentTarget), to=String(form.get('to')).trim(), amount=String(form.get('amount')).trim();
    if (!/^qor1[0-9a-z]{20,}$/i.test(to)) throw new Error('Enter a valid Diana QoreChain recipient address.');
    if (!/^[1-9][0-9]*$/.test(amount)) throw new Error('Amount must be a positive whole number of uqor.');
    setStatus('Waiting for you to review and approve the transfer in QoreX…');
    const result=await native.signAndBroadcast({chainId,messages:[{typeUrl:'/cosmos.bank.v1beta1.MsgSend',value:Uint8Array.from(encodeMsgSend(address,to,amount))}],memo:'',gasLimit:300000});
    if (result.code !== 0) throw new Error(`Transaction failed with code ${result.code}.`);
    $('result').hidden=false;
    const hash=encodeURIComponent(result.txHash);
    $('result').innerHTML=`<strong>Broadcast confirmed at height ${Number(result.height||0).toLocaleString()}</strong><p>Hybrid signature status: <strong>${result.shield||'not reported'}</strong></p><p>Transaction hash: <code>${result.txHash}</code></p><a target="_blank" rel="noreferrer" href="https://explore.qore.network/tx/${hash}">View transaction on QoreChain explorer ↗</a> <span>Switch the explorer to Testnet.</span>`;
    setStatus(result.shield==='shielded'?'Confirmed with QoreX hybrid signing. Record this hash in README and your demo video.':'Transaction confirmed; QoreX did not report shielded status. Do not present it as hybrid-signed.');
  } catch(error) { setStatus(error.message || String(error)); }
});
