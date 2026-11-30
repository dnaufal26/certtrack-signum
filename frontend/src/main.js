import { initArchive } from "./archive.js";
import "./style.css";
import {
  BrowserProvider,
  Contract,
  JsonRpcProvider
} from "ethers";
import QRCode from "qrcode";


const RPC_URL =
  import.meta.env.VITE_RPC_URL ||
  "https://ethereum-sepolia-rpc.publicnode.com";

const CHAIN_ID = BigInt(
  import.meta.env.VITE_CHAIN_ID || "11155111"
);

const CONTRACT_ADDRESS =
  import.meta.env.VITE_CONTRACT_ADDRESS || "0x4fA14044501169Ee12D955492f7457091Fc8fDbA";


// ABI sesuai CertRegistry.sol pada repository
const ABI = [
  "function issuerA() view returns (address)",
  "function approverB() view returns (address)",
  "function issue(string id, bytes32 pdfHash)",
  "function check(string id, bytes32 candidateHash) view returns (bool exists, bool hashMatches, bool isRevoked, address recordedIssuer)",
  "function proposeRevoke(string id, bytes32 baHash)",
  "function reviewRevoke(string id, uint256 pid, bool ok)",
  "function pendingProposalId(string id) view returns (uint256)",
  "function revokeProposals(string id, uint256 pid) view returns (bytes32 baHash, uint8 status)"
];

const $ = (id) => document.getElementById(id);


const params = new URLSearchParams(window.location.search);

const isAdmin =
  params.get("admin") === "1" && !params.has("id");

$("public-view").hidden = isAdmin;
$("admin-view").hidden = !isAdmin;

document.title = isAdmin
  ? "Portal Pengurus | CertTrack Signum"
  : "Verifikasi Sertifikat | CertTrack Signum";


const rpc = new JsonRpcProvider(RPC_URL);


function show(message) {
  const output = document.getElementById("output");

  output.textContent = message;

  output.scrollIntoView({
    behavior: "smooth",
    block: "center"
  });
}

function getId(elementId) {
  const id = $(elementId).value.trim();
  if (!id) throw new Error("ID sertifikat wajib diisi.");
  return id;
}

function getFile(elementId) {
  const file = $(elementId).files[0];

  if (!file) {
    throw new Error("Pilih file PDF terlebih dahulu.");
  }

  if (!file.name.toLowerCase().endsWith(".pdf")) {
    throw new Error("File harus berformat PDF.");
  }

  return file;
}

function getReadContract() {
  if (!/^0x[a-fA-F0-9]{40}$/.test(CONTRACT_ADDRESS)) {
    throw new Error(
      "Alamat kontrak belum diisi. Selesaikan deployment Hardhat."
    );
  }

  return new Contract(CONTRACT_ADDRESS, ABI, rpc);
}

// Menghitung SHA-256 langsung dari byte PDF
async function sha256File(file) {
  const bytes = await file.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", bytes);

  const hex = Array.from(
    new Uint8Array(digest),
    (byte) => byte.toString(16).padStart(2, "0")
  ).join("");

  return "0x" + hex;
}

// Mendapatkan kontrak yang dapat mengirim transaksi
async function getWriteContract(role = null) {
  if (!window.ethereum) {
    throw new Error(
      "MetaMask belum tersedia di browser."
    );
  }

  const browserProvider = new BrowserProvider(window.ethereum);

  await browserProvider.send("eth_requestAccounts", []);

  const network = await browserProvider.getNetwork();

  if (network.chainId !== CHAIN_ID) {
    throw new Error(
      `Pilih jaringan yang sesuai (Chain ID ${CHAIN_ID}).`
    );
  }

  const signer = await browserProvider.getSigner();
  const address = await signer.getAddress();

  // Memeriksa peran sebelum mengirim transaksi
  if (role === "A" || role === "B") {
    const reader = getReadContract();

    const allowedAddress = role === "A"
      ? await reader.issuerA()
      : await reader.approverB();

    if (address.toLowerCase() !== allowedAddress.toLowerCase()) {
      throw new Error(
        `Wallet ini bukan akun ${role}. Ganti akun MetaMask.`
      );
    }
  }

  $("wallet-status").textContent = `Wallet: ${address}`;

  return new Contract(CONTRACT_ADDRESS, ABI, signer);
}

// Menampilkan error secara aman kepada pengguna
async function run(action) {
  try {
    await action();
  } catch (error) {
    console.error(error);

    show(
      "GAGAL:\n" +
      (error.shortMessage || error.reason || error.message)
    );
  }
}

// 1. Memeriksa koneksi jaringan
async function checkNetwork() {
  try {
    const network = await rpc.getNetwork();

    const contract = getReadContract();
    const code = await rpc.getCode(CONTRACT_ADDRESS);

    if (code === "0x") {
      throw new Error("Kontrak tidak ditemukan pada jaringan ini.");
    }

    const issuer = await contract.issuerA();
    const approver = await contract.approverB();

    $("network-status").textContent =
      `Terhubung | Chain ID: ${network.chainId} | ` +
      `Issuer A: ${issuer} | Approver B: ${approver}`;
  } catch (error) {
    $("network-status").textContent =
      "Belum terhubung: " + error.message;
  }
}

// 2. Hubungkan wallet
$("connect-wallet").addEventListener("click", () => run(async () => {
  await getWriteContract();
  show("Wallet berhasil dihubungkan.");
}));

// 3. Membuat QR dari ID sertifikat
let qrGenerated = false;

$("qr-id").addEventListener("input", () => {
  qrGenerated = false;
});

$("generate-qr").addEventListener("click", () => run(async () => {
  const id = getId("qr-id");

  const verificationUrl =
    `${window.location.origin}/?id=${encodeURIComponent(id)}`;

  await QRCode.toCanvas(
    $("qr-canvas"),
    verificationUrl,
    { width: 240, margin: 2 }
  );

  qrGenerated = true;

  show(
    "QR berhasil dibuat.\n" +
    "ID: " + id + "\n" +
    "URL: " + verificationUrl + "\n\n" +
    "Masukkan QR ke desain sertifikat sebelum ekspor PDF final."
  );
}));

$("download-qr").addEventListener("click", () => run(async () => {
  if (!qrGenerated) {
    throw new Error("Buat QR terlebih dahulu.");
  }

  const id = getId("qr-id");
  const a = document.createElement("a");

  a.href = $("qr-canvas").toDataURL("image/png");
  a.download = `qr-${id}.png`;
  a.click();
}));

// 4. Menghitung hash PDF tanpa wallet
$("preview-hash").addEventListener("click", () => run(async () => {
  const file = getFile("issue-file");
  const hash = await sha256File(file);

  show(
    "SHA-256 PDF:\n" + hash + "\n\n" +
    "Nama file: " + file.name + "\n" +
    "Belum dicatat ke blockchain."
  );
}));

// 5. Menerbitkan sertifikat
$("issue-button").addEventListener("click", () => run(async () => {
  const id = getId("issue-id");
  const file = getFile("issue-file");
  const hash = await sha256File(file);

  const contract = await getWriteContract("A");

  show("Menunggu persetujuan transaksi dari MetaMask...");

  const tx = await contract.issue(id, hash);

  show("Transaksi dikirim. Menunggu konfirmasi...");

  const receipt = await tx.wait();

  show(
    "SERTIFIKAT BERHASIL DITERBITKAN\n\n" +
    "ID: " + id + "\n" +
    "SHA-256: " + hash + "\n" +
    "Transaction Hash: " + tx.hash + "\n" +
    "Gas Used: " + receipt.gasUsed.toString()
  );
}));


// 6. Memeriksa sertifikat tanpa wallet
$("verify-button").addEventListener("click", async () => {
  const button = $("verify-button");
  const status = $("verify-status");
  const details = $("verify-details");

  button.disabled = true;
  $("verify-id").disabled = true;
  $("verify-file").disabled = true;

  button.textContent = "Memeriksa sertifikat...";
  status.dataset.status = "";
  status.textContent = "Sedang melakukan pemeriksaan...";
  details.hidden = true;

  try {
    const id = getId("verify-id");
    const file = getFile("verify-file");
    const hash = await sha256File(file);

    const network = await rpc.getNetwork();

    if (network.chainId !== CHAIN_ID) {
      throw new Error("Jaringan RPC tidak sesuai.");
    }

    const contract = getReadContract();

    const [exists, matches, revoked, issuer] =
      await contract.check(id, hash);

    let result;
    let message;

    if (!exists) {
      result = "TIDAK TERDAFTAR";
      message =
        "ID sertifikat tidak ditemukan pada registry.";

    } else if (revoked) {
      result = "DICABUT";
      message = matches
        ? "Dokumen cocok, tetapi sertifikat telah dicabut."
        : "ID telah dicabut dan PDF juga tidak cocok.";

    } else if (!matches) {
      result = "TIDAK COCOK";
      message =
        "PDF berbeda dari dokumen yang tercatat saat penerbitan.";

    } else {
      result = "VALID";
      message =
        "Dokumen cocok dengan catatan penerbitan dan masih berlaku.";
    }

    status.dataset.status = result;
    status.textContent = `${result} — ${message}`;

    $("verify-detail-output").textContent = [
      `ID Sertifikat: ${id}`,
      `Nama file: ${file.name}`,
      `Terdaftar: ${exists}`,
      `Hash cocok: ${matches}`,
      `Dicabut: ${revoked}`,
      `Alamat penerbit: ${issuer}`,
      `SHA-256 kandidat: ${hash}`,
      `Chain ID: ${CHAIN_ID}`,
      `Contract: ${await contract.getAddress()}`
    ].join("\n");

    details.hidden = false;
    details.open = false;

  } catch (error) {
    status.dataset.status = "ERROR";
    status.textContent =
      "Pemeriksaan belum dapat diselesaikan. " +
      (error.shortMessage || error.message);

    console.error(error);
  } finally {
    button.disabled = false;
    $("verify-id").disabled = false;
    $("verify-file").disabled = false;
    button.textContent = "Periksa Sertifikat";
  }
});

function resetVerification() {
  $("verify-status").dataset.status = "";
  $("verify-status").textContent =
    "Silakan lakukan pemeriksaan.";
  $("verify-details").hidden = true;
}

$("verify-id").addEventListener("input", resetVerification);
$("verify-file").addEventListener("change", resetVerification);


// 7. Mengajukan pencabutan oleh A
$("propose-button").addEventListener("click", () => run(async () => {
  const id = getId("revoke-id");
  const file = getFile("ba-file");
  const baHash = await sha256File(file);

  const contract = await getWriteContract("A");

  show("Menunggu persetujuan usulan pencabutan...");

  const tx = await contract.proposeRevoke(id, baHash);
  const receipt = await tx.wait();

  const reader = getReadContract();
  const pid = await reader.pendingProposalId(id);

  $("review-id").value = id;
  $("review-pid").value = pid.toString();

  show(
    "USULAN PENCABUTAN BERHASIL\n\n" +
    "ID: " + id + "\n" +
    "PID: " + pid.toString() + "\n" +
    "Hash berita acara: " + baHash + "\n" +
    "Status: PENDING\n" +
    "Transaction Hash: " + tx.hash + "\n" +
    "Gas Used: " + receipt.gasUsed.toString()
  );
}));

// 8. Membaca proposal yang masih menunggu
$("pending-button").addEventListener("click", () => run(async () => {
  const id = getId("revoke-id");
  const contract = getReadContract();

  const pid = await contract.pendingProposalId(id);

  if (pid === 0n) {
    show("Tidak ada usulan pending untuk ID " + id);
    return;
  }

  const [baHash, status] =
    await contract.revokeProposals(id, pid);

  $("review-id").value = id;
  $("review-pid").value = pid.toString();

  show(
    "PROPOSAL DITEMUKAN\n\n" +
    "ID: " + id + "\n" +
    "PID: " + pid.toString() + "\n" +
    "BA Hash: " + baHash + "\n" +
    "Status enum: " + status.toString() + "\n" +
    "(1 berarti Pending)"
  );
}));

// 9. Persetujuan atau penolakan oleh B
$("review-button").addEventListener("click", () => run(async () => {
  const id = getId("review-id");
  const pidText = $("review-pid").value.trim();

  if (!/^[1-9][0-9]*$/.test(pidText)) {
    throw new Error("PID harus berupa bilangan bulat positif.");
  }

  const pid = BigInt(pidText);
  
  const decision = $("review-decision").value;

  if (decision !== "true" && decision !== "false") {
    throw new Error("Pilih keputusan terlebih dahulu.");
  }

  const approved = decision === "true";


  const reader = getReadContract();
  const pendingPid = await reader.pendingProposalId(id);

  if (pendingPid !== pid) {
    throw new Error("PID bukan proposal yang sedang pending.");
  }

  const contract = await getWriteContract("B");

  show("Menunggu persetujuan transaksi dari akun B...");

  const tx = await contract.reviewRevoke(id, pid, approved);
  const receipt = await tx.wait();

  show(
    "KEPUTUSAN BERHASIL DICATAT\n\n" +
    "ID: " + id + "\n" +
    "PID: " + pid.toString() + "\n" +
    "Keputusan: " +
      (approved ? "DISETUJUI — DICABUT" : "DITOLAK — TETAP AKTIF") +
    "\nTransaction Hash: " + tx.hash +
    "\nGas Used: " + receipt.gasUsed.toString()
  );
}));


// Membaca ID dari QR
const idFromUrl = params.get("id");

if (idFromUrl) {
  $("verify-id").value = idFromUrl;
  $("qr-notice").hidden = false;

  const scrollToVerification = () => {
    const section = $("verify-section");

    section.classList.add("qr-arrival");

    const reducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;

    section.scrollIntoView({
      behavior: reducedMotion ? "auto" : "smooth",
      block: "start"
    });
  };

  if (document.readyState === "complete") {
    scrollToVerification();
  } else {
    window.addEventListener(
      "load",
      scrollToVerification,
      { once: true }
    );
  }
}

// Informasi teknis koneksi hanya pada portal pengurus

if (isAdmin) {
  checkNetwork();

  initArchive({
    getReadContract,
    sha256File,
    chainId: CHAIN_ID,
    rpc
  });
}
