export async function validateDocumentHash({ contract, id, kind, pid }, hash) {
  if (kind === "certificate") {
    const [exists, matches, revoked] = await contract.check(id, hash);
    if (!exists) throw new Error("Sertifikat belum terdaftar.");
    if (!matches) throw new Error("Hash PDF tidak cocok.");
    return revoked ? "DICABUT" : "VALID";
  }

  const [baHash, status] = await contract.revokeProposals(id, BigInt(pid));
  if (BigInt(status) === 0n) throw new Error("Proposal tidak ditemukan.");
  if (baHash.toLowerCase() !== hash.toLowerCase()) {
    throw new Error("Hash berita acara tidak cocok.");
  }
  return `Status proposal: ${status}`;
}

export async function verifyArchivedPdf(context, data, indexedHash, sha256File) {
  const hash = (await sha256File(data)).toLowerCase();
  if (hash !== indexedHash.toLowerCase()) {
    throw new Error("Integritas file arsip gagal.");
  }
  const status = await validateDocumentHash(context, hash);
  return { data, status, hash };
}
