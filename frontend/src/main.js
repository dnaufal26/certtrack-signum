import "./style.css";
import {
  BrowserProvider,
  Contract,
  JsonRpcProvider,
  getAddress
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


const CONTRACT_V2_ADDRESS =
  import.meta.env.VITE_CONTRACT_V2_ADDRESS || "0xdd46a8bdd707d981846b4e4a48615aaf69050f9f";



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


// ABI tambahan untuk CertRegistry V2
const ABI_V2 = [
  ...ABI,
  "function governance() view returns (address)",
  "function proposalProposer(string id, uint256 pid) view returns (address)",
  "function setRoles(address newIssuer, address newApprover)",
  "function cancelPending(string id, uint256 pid)"
];



// Konfigurasi masing-masing registry
const REGISTRIES = {
  "1": {
    address: CONTRACT_ADDRESS,
    abi: ABI,
    name: "Registry V1"
  },

  "2": {
    address: CONTRACT_V2_ADDRESS,
    abi: ABI_V2,
    name: "Registry V2"
  }
};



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

function getNewCertificateId(elementId) {
  const id = getId(elementId);
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) {
    throw new Error("ID baru harus terdiri dari 1–100 huruf, angka, tanda hubung, atau garis bawah.");
  }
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


// Membaca versi registry dari dropdown
function getPublicRegistryVersion() {
  return $("public-registry").value;
}

function getAdminRegistryVersion() {
  return $("admin-registry").value;
}

// Mengambil konfigurasi registry sesuai versi
function getRegistryConfig(version) {
  if (version !== "1" && version !== "2") {
    throw new Error("Versi registry tidak dikenali.");
  }

  const config = REGISTRIES[version];

  if (!/^0x[a-fA-F0-9]{40}$/.test(config.address)) {
    throw new Error(
      `Alamat Registry V${version} belum dikonfigurasi.`
    );
  }

  return config;
}

// Membentuk kontrak untuk pembacaan blockchain
function getReadContract(version = "1") {
  const config = getRegistryConfig(version);

  return new Contract(
    config.address,
    config.abi,
    rpc
  );
}




// Menghitung SHA-256 langsung dari byte PDF
async function sha256File(file) {
  const bytes = await file.arrayBuffer();
  if (new TextDecoder().decode(bytes.slice(0, 5)) !== "%PDF-") {
    throw new Error("Berkas tidak memiliki format PDF yang valid.");
  }
  const digest = await crypto.subtle.digest("SHA-256", bytes);

  const hex = Array.from(
    new Uint8Array(digest),
    (byte) => byte.toString(16).padStart(2, "0")
  ).join("");

  return "0x" + hex;
}

// Mendeteksi peran wallet berdasarkan registry aktif
async function getWalletRoles(reader, address, version) {
  const account = address.toLowerCase();

  const [issuer, approver] = await Promise.all([
    reader.issuerA(),
    reader.approverB()
  ]);

  const roles = [];

  // Memeriksa kewenangan Issuer A
  if (account === issuer.toLowerCase()) {
    roles.push("Issuer A — Penerbit Sertifikat");
  }

  // Memeriksa kewenangan Approver B
  if (account === approver.toLowerCase()) {
    roles.push("Approver B — Pengesah Pencabutan");
  }

  // Memeriksa Governance khusus V2
  if (version === "2") {
    const governance = await reader.governance();

    if (account === governance.toLowerCase()) {
      roles.push("Governance G — Tata Kelola Pengurus");
    }
  }

  return roles;
}


// Menyimpan hasil pemeriksaan kewenangan wallet
let walletPermissions = null;
let archiveClient = null;
let archivedMinutes = null;
let reviewContextRevision = 0;

// Mengatur tombol transaksi berdasarkan peran wallet
function applyTransactionPermissions() {
  const selector = $("admin-registry");
  const version = getAdminRegistryVersion();

  const isBusy = selector.disabled;

  const isVerified =
    walletPermissions !== null &&
    walletPermissions.version === version;

  const roles = isVerified
    ? walletPermissions.roles
    : [];

  const canIssue = roles.includes(
    "Issuer A — Penerbit Sertifikat"
  );

  const canReview = roles.includes(
    "Approver B — Pengesah Pencabutan"
  );
  const canGovern = roles.includes("Governance G — Tata Kelola Pengurus");

  // Kewenangan Issuer A
  $("issue-button").disabled =
    isBusy || !canIssue;

  $("propose-button").disabled =
    isBusy || !canIssue;

  // Kewenangan Approver B
  $("review-button").disabled =
    isBusy || !canReview;
  $("review-from-archive").disabled =
    isBusy || !canReview || !archiveClient;
  $("governance-section").hidden = version !== "2";
  $("rotate-roles").disabled = isBusy || !canGovern;
  $("cancel-proposal").disabled = isBusy || !canGovern;
}


// Memperbarui identitas wallet tanpa meminta koneksi baru
let walletRefreshSequence = 0;

async function refreshWalletStatus() {
  const sequence = ++walletRefreshSequence;
  const status = $("wallet-status");
  const version = getAdminRegistryVersion();

  status.style.whiteSpace = "pre-line";
  status.style.overflowWrap = "anywhere";

  // Menghapus kewenangan lama selama pemeriksaan
  walletPermissions = null;
  applyTransactionPermissions();

  // Memastikan hasil pemeriksaan masih relevan
  const isCurrent = () =>
    sequence === walletRefreshSequence &&
    version === getAdminRegistryVersion();

  if (!window.ethereum) {
    status.textContent = "MetaMask belum tersedia.";
    return;
  }

  status.textContent = "Memeriksa identitas wallet...";

  try {
    // Membaca akun dan jaringan tanpa meminta izin baru
    const [accounts, chainIdHex] = await Promise.all([
      window.ethereum.request({
        method: "eth_accounts"
      }),
      window.ethereum.request({
        method: "eth_chainId"
      })
    ]);

    if (!isCurrent()) return;

    // Memeriksa apakah wallet terhubung
    if (accounts.length === 0) {
      status.textContent =
        "Wallet belum terhubung atau akses akun tidak tersedia.";
      return;
    }

    const address = accounts[0];
    const walletChainId = BigInt(chainIdHex);

    // Memeriksa jaringan wallet
    if (walletChainId !== BigInt(CHAIN_ID)) {
      status.textContent = [
        "Wallet terhubung",
        `Alamat: ${address}`,
        `Chain ID wallet: ${walletChainId}`,
        `Chain ID diperlukan: ${CHAIN_ID}`,
        "Status: Jaringan tidak sesuai.",
        "Silakan pilih jaringan Sepolia."
      ].join("\n");

      return;
    }

    // Memeriksa jaringan RPC
    const network = await rpc.getNetwork();

    if (network.chainId !== BigInt(CHAIN_ID)) {
      throw new Error("Jaringan RPC tidak sesuai.");
    }

    // Membaca peran wallet dari blockchain
    const reader = getReadContract(version);

    const roles = await getWalletRoles(
      reader,
      address,
      version
    );

    if (!isCurrent()) return;

    // Menyimpan kewenangan yang berhasil diverifikasi
    walletPermissions = {
      version,
      roles
    };

    // Menampilkan identitas wallet
    status.textContent = [
      "Wallet terhubung",
      `Registry: V${version}`,
      `Alamat: ${address}`,
      `Chain ID: ${walletChainId}`,
      `Peran: ${roles.length > 0
        ? roles.join(" / ")
        : "Tidak Berwenang"}`,
      `Status: ${roles.length > 0
        ? "Pengurus berwenang"
        : "Tidak memiliki kewenangan pengurus"}`
    ].join("\n");

    // Memperbarui tombol sesuai kewenangan terbaru
    applyTransactionPermissions();

  } catch (error) {
    if (!isCurrent()) return;

    walletPermissions = null;
    applyTransactionPermissions();

    status.textContent =
      "Identitas wallet belum dapat diperiksa: " +
      (error.shortMessage || error.message);

    console.error(error);
  }
}


// Mendapatkan kontrak yang dapat mengirim transaksi
async function getWriteContract(role = null, version) {

  // Memastikan versi registry ditentukan secara eksplisit
  if (version !== "1" && version !== "2") {
    throw new Error("Tentukan versi registry terlebih dahulu.");
  }

  const config = getRegistryConfig(version);

  // Memastikan peran dikenali
  if (![null, "A", "B", "G"].includes(role)) {
    throw new Error("Peran pengurus tidak dikenali.");
  }

  // Governance hanya tersedia pada V2
  if (role === "G" && version !== "2") {
    throw new Error("Governance hanya tersedia pada Registry V2.");
  }

  // Memastikan MetaMask tersedia
  if (!window.ethereum) {
    throw new Error("MetaMask belum tersedia di browser.");
  }

  const browserProvider =
    new BrowserProvider(window.ethereum);

  await browserProvider.send("eth_requestAccounts", []);

  // Memastikan jaringan wallet sesuai
  const network = await browserProvider.getNetwork();

  if (network.chainId !== CHAIN_ID) {
    throw new Error(
      `Pilih jaringan yang sesuai (Chain ID ${CHAIN_ID}).`
    );
  }

  // Memastikan kontrak tersedia
  const code = await browserProvider.getCode(config.address);

  if (code === "0x") {
    throw new Error(
      `Registry V${version} tidak ditemukan pada jaringan ini.`
    );
  }

  // Mengambil akun yang terhubung
  const signer = await browserProvider.getSigner();
  const address = await signer.getAddress();

  // Membaca kewenangan dari kontrak tujuan
  const reader = new Contract(
    config.address,
    config.abi,
    browserProvider
  );

  let allowedAddress = null;

  if (role === "A") {
    allowedAddress = await reader.issuerA();

  } else if (role === "B") {
    allowedAddress = await reader.approverB();

  } else if (role === "G") {
    allowedAddress = await reader.governance();
  }

  // Memastikan wallet memiliki peran yang diperlukan
  if (
    allowedAddress &&
    address.toLowerCase() !== allowedAddress.toLowerCase()
  ) {
    throw new Error(
      `Wallet ini bukan akun ${role} pada Registry V${version}.`
    );
  }


// Memperbarui identitas dan peran wallet
await refreshWalletStatus();

  // Mengembalikan kontrak dengan signer
  return new Contract(
    config.address,
    config.abi,
    signer
  );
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


// 1. Memeriksa koneksi jaringan dan registry aktif
let networkCheckSequence = 0;

async function checkNetwork() {
  const sequence = ++networkCheckSequence;
  const version = getAdminRegistryVersion();
  const status = $("network-status");

  status.textContent =
    `Memeriksa Registry V${version}...`;

  try {
    // Memeriksa jaringan RPC
    const network = await rpc.getNetwork();

    if (network.chainId !== CHAIN_ID) {
      throw new Error("Jaringan RPC tidak sesuai.");
    }

    // Mengambil kontrak sesuai dropdown
    const contract = getReadContract(version);
    const contractAddress = await contract.getAddress();

    // Memastikan smart contract tersedia
    const code = await rpc.getCode(contractAddress);

    if (code === "0x") {
      throw new Error(
        "Kontrak tidak ditemukan pada jaringan ini."
      );
    }

    // Membaca identitas pengurus dari blockchain
    const [issuer, approver] = await Promise.all([
      contract.issuerA(),
      contract.approverB()
    ]);

    const information = [
      `Registry V${version} terhubung`,
      `Chain ID: ${network.chainId}`,
      `Contract: ${contractAddress}`,
      `Issuer A: ${issuer}`,
      `Approver B: ${approver}`
    ];

    // Governance hanya tersedia pada V2
    if (version === "2") {
      const governance = await contract.governance();

      information.push(
        `Governance G: ${governance}`
      );
    } else {
      information.push(
        "Governance: Tidak tersedia pada V1"
      );
    }

    // Mengabaikan hasil pemeriksaan yang sudah lama
    if (
      sequence !== networkCheckSequence ||
      version !== getAdminRegistryVersion()
    ) {
      return;
    }

    // Menampilkan informasi registry aktif
    status.style.whiteSpace = "pre-line";
    status.style.overflowWrap = "anywhere";

    status.textContent = information.join("\n");

  } catch (error) {
    if (sequence !== networkCheckSequence) return;

    status.textContent =
      `Registry V${version} belum terhubung: ` +
      (error.shortMessage || error.message);

    console.error(error);
  }
}


// Memperbarui informasi saat registry diganti
$("admin-registry").addEventListener("change", () => {

  // Membersihkan data review dari registry sebelumnya
  $("review-id").value = "";
  $("review-pid").value = "";
  $("review-decision").value = "";

  // Membaca informasi registry yang baru dipilih
  checkNetwork();

  // Memperbarui identitas wallet secara otomatis
  refreshWalletStatus();
});




// 2. Hubungkan wallet
$("connect-wallet").addEventListener("click", () => run(async () => {

  const version = getAdminRegistryVersion();
  const selector = $("admin-registry");
  const button = $("connect-wallet");

  if (selector.disabled) return;

  selector.disabled = true;
  button.disabled = true;

  applyTransactionPermissions();

  try {
    const contract = await getWriteContract(null, version);

    show(
      "WALLET BERHASIL DIHUBUNGKAN\n\n" +
      "Registry: V" + version + "\n" +
      "Chain ID: " + CHAIN_ID + "\n" +
      "Contract: " + await contract.getAddress()
    );

  } finally {
    selector.disabled = false;
    button.disabled = false;

    await refreshWalletStatus();
  }
}));


// 3. Membuat QR dari ID sertifikat dan versi registry

let generatedQr = null;
let qrGenerationSequence = 0;

// Menghapus QR ketika ID atau registry berubah
function invalidateQr() {
  ++qrGenerationSequence;

  generatedQr = null;

  const canvas = $("qr-canvas");
  const context = canvas.getContext("2d");

  context.clearRect(
    0, 0, canvas.width, canvas.height
  );

  $("download-qr").disabled = true;
}

// QR lama tidak boleh digunakan jika ID berubah
$("qr-id").addEventListener("input", invalidateQr);

// QR lama tidak boleh digunakan jika registry berubah
$("admin-registry").addEventListener(
  "change",
  invalidateQr
);

// Tombol unduh dikunci sebelum QR dibuat
$("download-qr").disabled = true;

// Membuat QR berdasarkan registry aktif
$("generate-qr").addEventListener("click", () => run(async () => {

  invalidateQr();

  const sequence = qrGenerationSequence;
  const id = getId("qr-id");
  const version = getAdminRegistryVersion();

  // Memastikan konfigurasi registry tersedia
  const config = getRegistryConfig(version);

  // Membentuk URL verifikasi publik
  const url = new URL("/", window.location.origin);

  url.searchParams.set("id", id);
  url.searchParams.set("v", version);

  const verificationUrl = url.toString();

  // Membuat QR pada canvas sementara
  const temporaryCanvas =
    document.createElement("canvas");

  await QRCode.toCanvas(
    temporaryCanvas,
    verificationUrl,
    {
      width: 320,
      margin: 4,
      errorCorrectionLevel: "M"
    }
  );

  // Mengabaikan QR jika input berubah saat pembuatan
  if (
    sequence !== qrGenerationSequence ||
    version !== getAdminRegistryVersion() ||
    id !== $("qr-id").value.trim()
  ) {
    return;
  }

  // Menampilkan QR pada halaman
  const canvas = $("qr-canvas");

  canvas.width = temporaryCanvas.width;
  canvas.height = temporaryCanvas.height;

  canvas.getContext("2d").drawImage(
    temporaryCanvas, 0, 0
  );

  // Menyimpan identitas QR yang berhasil dibuat
  generatedQr = {
    id,
    version,
    url: verificationUrl
  };

  $("download-qr").disabled = false;

  show(
    "QR CODE BERHASIL DIBUAT\n\n" +
    "Registry: V" + version + "\n" +
    "ID Sertifikat: " + id + "\n" +
    "Contract: " + config.address + "\n\n" +
    "URL Verifikasi:\n" +
    verificationUrl + "\n\n" +
    "Masukkan QR ke desain sertifikat " +
    "sebelum ekspor PDF final."
  );
}));

// Mengunduh QR sebagai gambar PNG
$("download-qr").addEventListener("click", () => run(async () => {

  if (!generatedQr) {
    throw new Error("Buat QR terlebih dahulu.");
  }

  const currentId = getId("qr-id");
  const currentVersion = getAdminRegistryVersion();

  // Memastikan QR masih sesuai dengan input
  if (
    generatedQr.id !== currentId ||
    generatedQr.version !== currentVersion
  ) {
    invalidateQr();

    throw new Error(
      "ID atau registry berubah. Buat ulang QR."
    );
  }

  const safeId = generatedQr.id.replace(
    /[^a-zA-Z0-9_-]/g, "_"
  );

  const a = document.createElement("a");

  a.href = $("qr-canvas").toDataURL("image/png");

  a.download =
    `qr-v${generatedQr.version}-${safeId}.png`;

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
  const button = $("issue-button");
  const selector = $("admin-registry");
  const version = getAdminRegistryVersion();

  // Mengunci input selama penerbitan
  const controls = [
    button,
    selector,
    $("issue-id"),
    $("issue-file"),
    $("preview-hash"),
    $("connect-wallet")
  ];

  if (button.disabled || selector.disabled) return;

  const previousStates = controls.map(el => el.disabled);
  controls.forEach(el => el.disabled = true);

  applyTransactionPermissions();

  button.textContent = "Memproses penerbitan...";

  try {
    // Membaca ID dan PDF
    const id = getNewCertificateId("issue-id");
    const file = getFile("issue-file");
    const hash = await sha256File(file);

    // Memastikan wallet adalah Issuer A
    // pada registry yang dipilih
    const contract = await getWriteContract("A", version);
    const contractAddress = await contract.getAddress();

    // Memeriksa apakah ID sudah terdaftar
    const [exists] = await contract.check(id, hash);

    if (exists) {
      throw new Error(
        `ID sudah terdaftar pada Registry V${version}.`
      );
    }

    // Memastikan tujuan penerbitan sebelum transaksi
    const confirmed = window.confirm(
      "Konfirmasi penerbitan sertifikat\n\n" +
      "Registry: V" + version + "\n" +
      "ID: " + id + "\n" +
      "File: " + file.name + "\n" +
      "Contract: " + contractAddress
    );

    if (!confirmed) {
      show("Penerbitan dibatalkan sebelum transaksi.");
      return;
    }

    show(
      "Menunggu persetujuan MetaMask...\n\n" +
      "Registry: V" + version + "\n" +
      "ID: " + id + "\n" +
      "SHA-256: " + hash
    );

    // Mengirim transaksi ke blockchain
    const tx = await contract.issue(id, hash);

    show(
      "TRANSAKSI TELAH DIKIRIM\n\n" +
      "Registry: V" + version + "\n" +
      "Transaction Hash: " + tx.hash + "\n\n" +
      "Menunggu konfirmasi blockchain..."
    );

    // Menunggu transaksi tercatat
    const receipt = await tx.wait();

    if (!receipt || receipt.status !== 1) {
      throw new Error(
        "Keberhasilan transaksi belum dapat dikonfirmasi."
      );
    }

    // Menampilkan bukti penerbitan
    show(
      "SERTIFIKAT BERHASIL DITERBITKAN\n\n" +
      "Registry: V" + version + "\n" +
      "ID: " + id + "\n" +
      "Nama file: " + file.name + "\n" +
      "SHA-256: " + hash + "\n" +
      "Chain ID: " + CHAIN_ID + "\n" +
      "Contract: " + contractAddress + "\n" +
      "Transaction Hash: " + receipt.hash + "\n" +
      "Block Number: " + receipt.blockNumber + "\n" +
      "Gas Used: " + receipt.gasUsed.toString()
    );

  } finally {
    // Mengembalikan kondisi input
    controls.forEach((el, i) => {
      el.disabled = previousStates[i];
    });

    button.textContent = "Terbitkan Sertifikat";

    // Memeriksa kembali hak akses wallet
    await refreshWalletStatus();
  }
}));




// 6. Memeriksa sertifikat tanpa wallet
$("verify-button").addEventListener("click", async () => {
  const button = $("verify-button");
  const status = $("verify-status");
  const details = $("verify-details");
  const registrySelect = $("public-registry");

  // Mencegah perubahan input selama pemeriksaan
  button.disabled = true;
  registrySelect.disabled = true;
  $("verify-id").disabled = true;
  $("verify-file").disabled = true;

  button.textContent = "Memeriksa sertifikat...";
  status.dataset.status = "";
  status.textContent = "Sedang melakukan pemeriksaan...";
  details.hidden = true;

  try {
    // Menentukan registry yang dipilih pengguna
    const version = getPublicRegistryVersion();

    if (version !== "1" && version !== "2") {
      throw new Error(
        "Silakan pilih versi registry yang benar."
      );
    }

    // Mengambil ID dan menghitung hash PDF
    const id = getId("verify-id");
    const file = getFile("verify-file");
    const hash = await sha256File(file);

    // Memastikan jaringan blockchain sesuai
    const network = await rpc.getNetwork();

    if (network.chainId !== CHAIN_ID) {
      throw new Error("Jaringan RPC tidak sesuai.");
    }

    // Membaca kontrak sesuai pilihan registry
    const contract = getReadContract(version);

    // Memeriksa sertifikat pada blockchain
    const [exists, matches, revoked, issuer] =
      await contract.check(id, hash);

    let result;
    let message;

    if (!exists) {
      result = "TIDAK TERDAFTAR";
      message =
        `ID tidak ditemukan pada Registry V${version}.`;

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

    // Menampilkan hasil verifikasi
    status.dataset.status = result;
    status.textContent = `${result} — ${message}`;

    // Menampilkan informasi teknis pemeriksaan
    $("verify-detail-output").textContent = [
      `Registry: V${version}`,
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
    // Mengaktifkan kembali seluruh input
    button.disabled = false;
    registrySelect.disabled = false;
    $("verify-id").disabled = false;
    $("verify-file").disabled = false;

    button.textContent = "Periksa Sertifikat";
  }
});

// Menghapus hasil lama ketika input berubah
function resetVerification() {
  $("verify-status").dataset.status = "";
  $("verify-status").textContent =
    "Silakan lakukan pemeriksaan.";

  $("verify-details").hidden = true;
}

$("verify-id").addEventListener("input", resetVerification);
$("verify-file").addEventListener("change", resetVerification);
$("public-registry").addEventListener("change", resetVerification);



// Mengunci kontrol selama pengajuan dan pembacaan proposal
async function withRevokeControls(action) {
  const selector = $("admin-registry");

  if (selector.disabled) return;

  const version = getAdminRegistryVersion();


  const controls = [
    selector,
    $("propose-button"),
    $("pending-button"),
    $("revoke-id"),
    $("ba-file"),
    $("issue-button"),
    $("preview-hash"),
    $("review-button"),
    $("review-id"),
    $("review-pid"),
    $("review-decision"),
    $("connect-wallet"),
    $("review-ba-file"),
    $("check-ba-button"),
    $("review-from-archive")
  ];


  const previousStates = controls.map(el => el.disabled);

  controls.forEach(el => el.disabled = true);

  try {
    await action(version);
  } finally {
    controls.forEach((el, i) => {
      el.disabled = previousStates[i];
    });

    // Memeriksa ulang kewenangan wallet
    await refreshWalletStatus();
  }
}

// 7. Mengajukan pencabutan oleh A
$("propose-button").addEventListener("click", () => run(async () => {
  await withRevokeControls(async (version) => {

    const id = getId("revoke-id");
    const file = getFile("ba-file");
    const baHash = await sha256File(file);

    // Memastikan wallet adalah Issuer A
    const contract = await getWriteContract("A", version);
    const contractAddress = await contract.getAddress();

    // Memeriksa keberadaan dan status sertifikat
    const [exists, , revoked] =
      await contract.check(id, baHash);

    if (!exists) {
      throw new Error(
        `Sertifikat tidak ditemukan pada Registry V${version}.`
      );
    }

    if (revoked) {
      throw new Error("Sertifikat sudah dicabut.");
    }

    // Memastikan tidak ada proposal aktif sebelumnya
    const existingPid = await contract.pendingProposalId(id);

    if (existingPid !== 0n) {
      throw new Error(
        `Sudah ada proposal pending dengan PID ${existingPid}.`
      );
    }

    // Konfirmasi tujuan transaksi
    const confirmed = window.confirm(
      "Konfirmasi pengajuan pencabutan\n\n" +
      "Registry: V" + version + "\n" +
      "ID Sertifikat: " + id + "\n" +
      "Berita Acara: " + file.name + "\n" +
      "Contract: " + contractAddress + "\n\n" +
      "Sertifikat belum dicabut pada tahap ini."
    );

    if (!confirmed) {
      show("Pengajuan pencabutan dibatalkan.");
      return;
    }

    show(
      "Menunggu persetujuan MetaMask...\n\n" +
      "Registry: V" + version + "\n" +
      "ID: " + id + "\n" +
      "Hash berita acara: " + baHash
    );

    // Mengirim transaksi pengajuan
    const tx = await contract.proposeRevoke(id, baHash);

    show(
      "TRANSAKSI PENGAJUAN TELAH DIKIRIM\n\n" +
      "Transaction Hash: " + tx.hash + "\n" +
      "Menunggu konfirmasi blockchain..."
    );

    const receipt = await tx.wait();

    if (!receipt || receipt.status !== 1) {
      throw new Error(
        "Keberhasilan transaksi belum dapat dikonfirmasi."
      );
    }

    // Membaca PID setelah transaksi berhasil
    let pid;
    let recordedHash;
    let proposalStatus;

    try {
      pid = await contract.pendingProposalId(id);

      if (pid === 0n) {
        throw new Error("Tidak ada proposal aktif saat diperiksa.");
      }

      [recordedHash, proposalStatus] =
        await contract.revokeProposals(id, pid);

      if (
        recordedHash.toLowerCase() !== baHash.toLowerCase() ||
        proposalStatus !== 1n
      ) {
        throw new Error("Proposal aktif tidak sesuai.");
      }

    } catch (error) {
      show(
        "TRANSAKSI PENGAJUAN TERKONFIRMASI\n\n" +
        "Registry: V" + version + "\n" +
        "ID: " + id + "\n" +
        "Transaction Hash: " + receipt.hash + "\n\n" +
        "Detail proposal belum dapat dipastikan.\n" +
        "Gunakan Lihat Usulan Pending sebelum mencoba lagi."
      );

      console.error(error);
      return;
    }

    // Mengisi formulir pengesah B secara otomatis
    resetReviewBA(true);

    $("review-id").value = id;
    $("review-pid").value = pid.toString();
    $("review-decision").value = "";

    show(
      "USULAN PENCABUTAN BERHASIL\n\n" +
      "Registry: V" + version + "\n" +
      "ID: " + id + "\n" +
      "PID: " + pid.toString() + "\n" +
      "Nama berita acara: " + file.name + "\n" +
      "Hash berita acara: " + baHash + "\n" +
      "Status: PENDING\n" +
      "Sertifikat belum dicabut.\n\n" +
      "Chain ID: " + CHAIN_ID + "\n" +
      "Contract: " + contractAddress + "\n" +
      "Transaction Hash: " + receipt.hash + "\n" +
      "Block Number: " + receipt.blockNumber + "\n" +
      "Gas Used: " + receipt.gasUsed.toString()
    );
  });
}));

// 8. Membaca proposal yang masih menunggu
$("pending-button").addEventListener("click", () => run(async () => {
  await withRevokeControls(async (version) => {

    const id = getId("revoke-id");

    const network = await rpc.getNetwork();

    if (network.chainId !== CHAIN_ID) {
      throw new Error("Jaringan RPC tidak sesuai.");
    }

    const contract = getReadContract(version);
    const contractAddress = await contract.getAddress();

    const pid = await contract.pendingProposalId(id);

    // Membersihkan data review sebelumnya
    resetReviewBA(true);

    $("review-id").value = "";
    $("review-pid").value = "";
    $("review-decision").value = "";

    if (pid === 0n) {
      show(
        "TIDAK ADA PROPOSAL PENDING\n\n" +
        "Registry: V" + version + "\n" +
        "ID: " + id + "\n" +
        "Contract: " + contractAddress
      );
      return;
    }

    const [baHash, status] =
      await contract.revokeProposals(id, pid);

    $("review-id").value = id;
    $("review-pid").value = pid.toString();

    const statusNames = {
      "0": "NONE",
      "1": "PENDING",
      "2": "APPROVED",
      "3": "REJECTED",
      "4": "CANCELLED"
    };

    let proposerInfo = "";

    if (version === "2") {
      const proposer =
        await contract.proposalProposer(id, pid);

      proposerInfo = "\nPengusul: " + proposer;
    }

    show(
      "PROPOSAL DITEMUKAN\n\n" +
      "Registry: V" + version + "\n" +
      "ID: " + id + "\n" +
      "PID: " + pid.toString() + "\n" +
      "BA Hash: " + baHash + "\n" +
      "Status: " + (statusNames[status.toString()] || "UNKNOWN") +
      proposerInfo + "\n\n" +
      "Chain ID: " + CHAIN_ID + "\n" +
      "Contract: " + contractAddress
    );
  });
}));


// Membersihkan hasil pemeriksaan berita acara
function clearArchivedMinutes() {
  ++reviewContextRevision;
  if (!archivedMinutes) return;
  URL.revokeObjectURL(archivedMinutes.url);
  const link = $("review-archive-pdf");
  link.removeAttribute("href");
  link.hidden = true;
  archivedMinutes = null;
}

function resetReviewBA(clearFile = false) {
  $("review-ba-status").textContent =
    "Berita acara belum diperiksa.";

  if (clearFile) {
    $("review-ba-file").value = "";
    clearArchivedMinutes();
  }
}

function getReviewPid() {
  const text = $("review-pid").value.trim();
  if (!/^[1-9][0-9]{0,77}$/.test(text) || BigInt(text) >= (1n << 256n)) {
    throw new Error("PID harus berupa bilangan bulat positif yang sesuai dengan batas blockchain.");
  }
  return BigInt(text);
}

// Membandingkan PDF berita acara dengan hash blockchain
async function compareReviewBA(expectedHash, file = archivedMinutes?.file ?? getFile("review-ba-file")) {
  const actualHash = await sha256File(file);

  const matches =
    actualHash.toLowerCase() ===
    expectedHash.toLowerCase();

  $("review-ba-status").textContent = [
    matches
      ? "HASH COCOK"
      : "HASH TIDAK COCOK",

    `Nama file: ${file.name}`,
    `Hash blockchain: ${expectedHash}`,
    `Hash PDF: ${actualHash}`,

    matches
      ? "PDF sesuai dengan berita acara yang diajukan."
      : "PDF berbeda. Persetujuan tidak diperbolehkan."
  ].join("\n");

  return matches;
}

// Membersihkan hasil jika konteks pemeriksaan berubah
$("review-ba-file").addEventListener("change", () => {
  clearArchivedMinutes();
  resetReviewBA();
});

$("review-id").addEventListener("input", () => {
  resetReviewBA(true);
});

$("review-pid").addEventListener("input", () => {
  resetReviewBA(true);
});

$("admin-registry").addEventListener("change", () => {
  resetReviewBA(true);
});

// Memeriksa berita acara tanpa mengirim transaksi
$("check-ba-button").addEventListener("click", () => run(async () => {
  await withRevokeControls(async (version) => {

    resetReviewBA();

    const id = getId("review-id");
    const pid = getReviewPid();

    // Memastikan jaringan RPC sesuai
    const network = await rpc.getNetwork();

    if (network.chainId !== BigInt(CHAIN_ID)) {
      throw new Error("Jaringan RPC tidak sesuai.");
    }

    // Membaca kontrak sesuai registry aktif
    const reader = getReadContract(version);

    const pendingPid =
      await reader.pendingProposalId(id);

    if (pendingPid !== pid) {
      throw new Error(
        "PID bukan proposal pending pada registry ini."
      );
    }

    // Mengambil hash berita acara dari blockchain
    const [baHash, proposalStatus] =
      await reader.revokeProposals(id, pid);

    if (proposalStatus !== 1n) {
      throw new Error(
        "Proposal tidak berstatus PENDING."
      );
    }

    // Membandingkan hash PDF dengan hash blockchain
    await compareReviewBA(baHash);

  });
}));


// 9. Persetujuan atau penolakan oleh B
$("review-from-archive").addEventListener("click", () => run(async () => {
  await withRevokeControls(async (version) => {
    const id = getId("review-id");
    const pid = getReviewPid();
    resetReviewBA(true);
    const revision = reviewContextRevision;
    const contract = await getWriteContract("B", version);
    if (await contract.pendingProposalId(id) !== pid) {
      throw new Error("PID bukan proposal pending pada registry ini.");
    }
    const { data, hash } = await archiveClient.readMinutes(version, id, pid);
    const [expectedHash, status] = await contract.revokeProposals(id, pid);
    if (status !== 1n || expectedHash.toLowerCase() !== hash) {
      throw new Error("Proposal atau dokumen arsip berubah. Muat ulang berita acara.");
    }
    const file = new File([data], `BA-V${version}-${id}-${pid}.pdf`, { type: "application/pdf" });
    if (revision !== reviewContextRevision) return;
    const matches = await compareReviewBA(expectedHash, file);
    if (!matches || revision !== reviewContextRevision) return;
    const link = $("review-archive-pdf");
    const url = URL.createObjectURL(file);
    archivedMinutes = { file, url };
    link.href = url;
    link.hidden = false;
  });
}));

$("review-button").addEventListener("click", () => run(async () => {
  await withRevokeControls(async (version) => {

    // Membaca ID sertifikat
    const id = getId("review-id");

    // Memvalidasi Proposal ID
    const pid = getReviewPid();

    // Membaca keputusan Approver B
    const decision = $("review-decision").value;

    if (decision !== "true" && decision !== "false") {
      throw new Error("Pilih keputusan terlebih dahulu.");
    }

    const approved = decision === "true";

    // Memastikan wallet memiliki kewenangan B
    const contract = await getWriteContract("B", version);
    const contractAddress = await contract.getAddress();

    // Memastikan PID masih menunggu keputusan
    const pendingPid = await contract.pendingProposalId(id);

    if (pendingPid !== pid) {
      throw new Error(
        `PID bukan proposal pending pada Registry V${version}.`
      );
    }

    // Membaca hash berita acara dan status proposal
    const [baHash, proposalStatus] =
      await contract.revokeProposals(id, pid);

    if (proposalStatus !== 1n) {
      throw new Error("Proposal tidak berstatus PENDING.");
    }

    // Persetujuan wajib menggunakan berita acara yang cocok
    if (approved) {

      resetReviewBA();

      if (!archivedMinutes && $("review-ba-file").files.length === 0) {
        throw new Error(
          "Pilih PDF berita acara sebelum menyetujui pencabutan."
        );
      }

      const matches = await compareReviewBA(baHash);

      if (!matches) {
        throw new Error(
          "Persetujuan ditolak: hash berita acara tidak cocok."
        );
      }
    }

    // Menyiapkan informasi keputusan
    const decisionText = approved
      ? "SETUJUI PENCABUTAN"
      : "TOLAK PENCABUTAN";

    const consequence = approved
      ? "Sertifikat akan dicabut secara permanen."
      : "Sertifikat akan tetap aktif.";

    // Periksa juga konflik pengusul yang menjadi B sebelum konfirmasi.
    await contract.reviewRevoke.staticCall(id, pid, approved);

    // Konfirmasi sebelum mengirim transaksi
    const confirmed = window.confirm(
      "Konfirmasi keputusan pencabutan\n\n" +
      "Registry: V" + version + "\n" +
      "ID Sertifikat: " + id + "\n" +
      "PID: " + pid.toString() + "\n" +
      "BA Hash: " + baHash + "\n" +
      "Contract: " + contractAddress + "\n" +
      "Keputusan: " + decisionText + "\n\n" +
      consequence
    );

    if (!confirmed) {
      show("Pengiriman keputusan dibatalkan.");
      return;
    }



    show(
      "Menunggu persetujuan MetaMask...\n\n" +
      "Registry: V" + version + "\n" +
      "ID: " + id + "\n" +
      "PID: " + pid.toString() + "\n" +
      "Keputusan: " + decisionText
    );

    // Mengirim transaksi keputusan
    const tx = await contract.reviewRevoke(
      id, pid, approved
    );

    show(
      "TRANSAKSI KEPUTUSAN TELAH DIKIRIM\n\n" +
      "Transaction Hash: " + tx.hash + "\n\n" +
      "Menunggu konfirmasi blockchain..."
    );

    const receipt = await tx.wait();

    if (!receipt || receipt.status !== 1) {
      throw new Error(
        "Keberhasilan transaksi belum dapat dikonfirmasi."
      );
    }

    // Memeriksa keadaan blockchain setelah transaksi
    try {
      const [, finalStatus] =
        await contract.revokeProposals(id, pid, {
          blockTag: receipt.blockNumber
        });

      const [exists, , revoked] =
        await contract.check(id, baHash, {
          blockTag: receipt.blockNumber
        });

      const expectedStatus = approved ? 2n : 3n;

      if (
        !exists ||
        finalStatus !== expectedStatus ||
        revoked !== approved
      ) {
        throw new Error(
          "Status akhir belum sesuai hasil yang diharapkan."
        );
      }

      $("review-decision").value = "";

      show(
        "KEPUTUSAN BERHASIL DICATAT\n\n" +
        "Registry: V" + version + "\n" +
        "ID: " + id + "\n" +
        "PID: " + pid.toString() + "\n" +
        "BA Hash: " + baHash + "\n" +
        "Keputusan: " +
        (approved ? "DISETUJUI" : "DITOLAK") + "\n" +
        "Status Proposal: " +
        (approved ? "APPROVED" : "REJECTED") + "\n" +
        "Status Sertifikat: " +
        (revoked ? "DICABUT" : "TETAP AKTIF") + "\n" +
        "isRevoked: " + revoked + "\n\n" +
        "Chain ID: " + CHAIN_ID + "\n" +
        "Contract: " + contractAddress + "\n" +
        "Transaction Hash: " + receipt.hash + "\n" +
        "Block Number: " + receipt.blockNumber + "\n" +
        "Gas Used: " + receipt.gasUsed.toString()
      );

    } catch (error) {
      show(
        "TRANSAKSI KEPUTUSAN TERKONFIRMASI\n\n" +
        "Registry: V" + version + "\n" +
        "ID: " + id + "\n" +
        "PID: " + pid.toString() + "\n" +
        "Transaction Hash: " + receipt.hash + "\n\n" +
        "Status akhir belum dapat diperiksa.\n" +
        "Periksa blockchain sebelum mengirim ulang."
      );

      console.error(error);
    }
  });
}));




async function runGovernance(action) {
  await run(async () => {
    const selector = $("admin-registry");
    if (selector.disabled || selector.value !== "2") return;
    selector.disabled = true;
    applyTransactionPermissions();
    try {
      const contract = await getWriteContract("G", "2");
      await action(contract);
    } finally {
      selector.disabled = false;
      await Promise.all([refreshWalletStatus(), checkNetwork()]);
    }
  });
}

$("rotate-roles").addEventListener("click", () => runGovernance(async (contract) => {
  const issuer = getAddress($("new-issuer").value.trim());
  const approver = getAddress($("new-approver").value.trim());
  await contract.setRoles.staticCall(issuer, approver);
  if (!window.confirm(`Ganti pengurus Registry V2?\n\nPenerbit A: ${issuer}\nPengesah B: ${approver}`)) return;
  const receipt = await (await contract.setRoles(issuer, approver)).wait();
  if (receipt?.status !== 1) throw new Error("Rotasi pengurus belum terkonfirmasi.");
  $("new-issuer").value = "";
  $("new-approver").value = "";
  show(`PENGURUS REGISTRY V2 DIPERBARUI\nPenerbit A: ${issuer}\nPengesah B: ${approver}\nTransaksi: ${receipt.hash}`);
}));

$("cancel-proposal").addEventListener("click", () => runGovernance(async (contract) => {
  const id = getId("cancel-id");
  const pid = await contract.pendingProposalId(id);
  if (pid === 0n) throw new Error("Tidak ada usulan pencabutan yang menunggu keputusan.");
  await contract.cancelPending.staticCall(id, pid);
  if (!window.confirm(`Batalkan usulan pencabutan #${pid} untuk ${id} pada Registry V2?`)) return;
  const receipt = await (await contract.cancelPending(id, pid)).wait();
  if (receipt?.status !== 1) throw new Error("Pembatalan usulan belum terkonfirmasi.");
  $("cancel-id").value = "";
  show(`USULAN PENCABUTAN DIBATALKAN\nID: ${id}\nPID: ${pid}\nTransaksi: ${receipt.hash}`);
}));

// Membaca ID dan versi registry dari QR

const idFromUrl = params.get("id");
const versionFromUrl = params.get("v");

if (!isAdmin && params.has("id")) {

  const notice = $("qr-notice");
  const selector = $("public-registry");

  const id = (idFromUrl || "").trim();

  // Menolak parameter ID kosong atau ganda
  const validId =
    id.length > 0 &&
    params.getAll("id").length === 1;

  // QR lama tanpa parameter versi menggunakan V1
  const version = versionFromUrl === null
    ? "1"
    : versionFromUrl;

  // Memastikan versi QR dikenali
  const validVersion =
    (version === "1" || version === "2") &&
    params.getAll("v").length <= 1;

  notice.hidden = false;

  if (validId) {
    $("verify-id").value = id;
  }

  if (!validId) {

    selector.selectedIndex = -1;

    notice.textContent =
      "ID pada tautan QR tidak valid. " +
      "Silakan masukkan ID dan pilih registry secara manual.";

  } else if (!validVersion) {

    // Jangan menggunakan V1 sebagai fallback
    // jika parameter versi tersedia tetapi salah
    selector.selectedIndex = -1;

    notice.textContent =
      "Versi registry pada QR tidak dikenali. " +
      "Silakan pilih versi yang benar secara manual.";

  } else {

    // Mengisi registry secara otomatis
    selector.value = version;

    notice.textContent =
      `ID sertifikat telah terbaca dari QR. ` +
      `Registry V${version} dipilih otomatis. ` +
      "Silakan pilih PDF asli untuk melanjutkan.";
  }

  // Menghapus notifikasi QR ketika pengguna
  // mengganti ID atau versi secara manual
  $("verify-id").addEventListener("input", () => {
    notice.hidden = true;
  });

  selector.addEventListener("change", () => {
    notice.hidden = true;
  });

  // Melakukan scroll menuju formulir verifikasi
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

  import("./archive.js").then(({ initArchive }) => {
    archiveClient = initArchive({
      getReadContract, sha256File, chainId: CHAIN_ID, rpc,
      onSessionEnded: () => {
        clearArchivedMinutes();
        resetReviewBA();
      }
    });
    applyTransactionPermissions();
  }).catch((error) => {
    $("archive-auth-status").textContent =
      "Arsip gagal dimuat. Muat ulang halaman untuk mencoba lagi.";
    console.error(error);
  });
}

// 10. Mendeteksi perubahan wallet MetaMask secara otomatis
if (isAdmin) {

  if (window.ethereum && window.ethereum.on) {

    // Ketika akun MetaMask berubah
    window.ethereum.on("accountsChanged", () => {
      resetReviewBA(true);
      refreshWalletStatus();
    });

    // Ketika jaringan MetaMask berubah
    window.ethereum.on("chainChanged", () => {
      resetReviewBA(true);
      refreshWalletStatus();
    });

    // Ketika provider terhubung kembali
    window.ethereum.on("connect", () => {
      refreshWalletStatus();
    });


    // Ketika provider kehilangan koneksi
    window.ethereum.on("disconnect", () => {
      ++walletRefreshSequence;
      resetReviewBA(true);

      // Menghapus kewenangan wallet
      walletPermissions = null;
      applyTransactionPermissions();

      $("wallet-status").textContent =
        "Koneksi MetaMask terputus. " +
        "Periksa wallet atau muat ulang halaman.";
    });

  }

  // Memeriksa wallet saat halaman pertama kali dibuka
  refreshWalletStatus();
}
