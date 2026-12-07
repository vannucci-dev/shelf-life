// Prints a new Web Push (VAPID) key pair as a .env file for `supabase secrets set
// --env-file`, in the usual web-push format: base64url public point and private
// scalar. Used by the deploy workflow when the keys don't exist yet (task 14).
const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
  'sign',
  'verify',
]);
const publicKey = Buffer.from(await crypto.subtle.exportKey('raw', pair.publicKey)).toString(
  'base64url',
);
const { d } = await crypto.subtle.exportKey('jwk', pair.privateKey);
process.stdout.write(`VAPID_PUBLIC_KEY=${publicKey}\nVAPID_PRIVATE_KEY=${d}\n`);
