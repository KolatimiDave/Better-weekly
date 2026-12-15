// Only known Supabase email verification types; never accept a destination URL.
export function readEmailProof(fragment) {
  const params = new URLSearchParams(String(fragment ?? '').replace(/^#/, ''));
  const token = params.getAll('token_hash');
  const type = params.getAll('type');
  if (token.length !== 1 || type.length !== 1 ||
      !/^[A-Za-z0-9_-]{32,256}$/.test(token[0]) ||
      !['email','recovery'].includes(type[0])) return null;
  return {token_hash:token[0], type:type[0]};
}
export async function verifyEmailProof(client, proof) {
  if (!proof || !['email','recovery'].includes(proof.type)) throw new Error('Invalid verification link');
  const {data,error} = await client.auth.verifyOtp(proof);
  if (error || !data?.session || !data?.user) throw new Error('Verification failed');
  return {type:proof.type, userId:data.user.id};
}
