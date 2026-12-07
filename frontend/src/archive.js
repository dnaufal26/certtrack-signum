
import { createClient, isAuthSessionMissingError } from "@supabase/supabase-js";
import { validateDocumentHash, verifyArchivedPdf } from "./archive-integrity.js";

export function initArchive({
  getReadContract,
  sha256File,
  chainId,
  rpc,
  onSessionEnded
}) {
  const $ = (id) => document.getElementById(id);

  const url = import.meta.env.VITE_SUPABASE_URL;
  const key =
    import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;


  if (!url || !key) {
    $("archive-auth-status").textContent =
      "Konfigurasi Supabase belum tersedia.";

    for (const id of [
      "archive-login", "archive-logout",
      "archive-save", "archive-download"
    ]) {
      $(id).disabled = true;
    }

    return null;
  }

  const supabase = createClient(url, key);
  const bucket = supabase.storage.from("certificates");
  const authStatus = $("archive-auth-status");

  supabase.auth.onAuthStateChange((event) => {
    if (event === "SIGNED_OUT") {
      authStatus.textContent = "Belum login ke arsip.";
      onSessionEnded();
    }
  });

  function show(text) {
    $("archive-result").textContent = text;
  }


let busy = false;

async function run(action) {
  if (busy) return;

  busy = true;

  const controls = [
    "archive-login",
    "archive-logout",
    "archive-save",
    "archive-download",
    "archive-email",
    "archive-password",
    "archive-registry",
    "archive-id",
    "archive-kind",
    "archive-pid",
    "archive-file"
  ].map($);

  const previousStates =
    controls.map(el => el.disabled);

  controls.forEach(el => {
    el.disabled = true;
  });

  try {
    await action();

  } catch (error) {
    show(
      "GAGAL: " +
      (error.message || String(error))
    );

    console.error(error);

  } finally {
    busy = false;

    controls.forEach((el, i) => {
      el.disabled = previousStates[i];
    });
  }
}


  async function requireMember() {
    const { data: { user }, error } =
      await supabase.auth.getUser();

    if (isAuthSessionMissingError(error) || error?.status === 401 || (!error && !user)) {
      throw new Error("Silakan login sebagai petugas arsip.");
    }
    if (error) throw new Error("Layanan autentikasi belum dapat memeriksa sesi. Coba lagi.");

    const { data, error: memberError } = await supabase
      .from("archive_members")
      .select("user_id")
      .eq("user_id", user.id)
      .maybeSingle();

    if (memberError) {
      throw new Error("Sesi terautentikasi, tetapi keanggotaan arsip belum dapat diperiksa. Coba lagi.");
    }
    if (!data) {
      await supabase.auth.signOut({ scope: "local" });
      authStatus.textContent = "Akun tidak memiliki akses arsip.";
      throw new Error(authStatus.textContent);
    }

    return user;
  }

  $("archive-login").addEventListener("click", () =>
    run(async () => {
      const email = $("archive-email").value.trim();
      const password = $("archive-password").value;
      if (!email || !password) throw new Error("Isi email dan kata sandi akun petugas.");

      const { error } =
        await supabase.auth.signInWithPassword({
          email, password
        });

      $("archive-password").value = "";

      if (error) {
        const messages = {
          invalid_credentials: "Email atau kata sandi tidak cocok. Gunakan akun petugas yang terdaftar.",
          email_not_confirmed: "Konfirmasi email akun petugas sebelum login.",
          over_request_rate_limit: "Terlalu banyak permintaan login. Coba kembali beberapa saat lagi.",
        };
        throw new Error(messages[error.code] ?? "Login belum berhasil. Periksa koneksi dan coba lagi.");
      }
      await requireMember();
      authStatus.textContent = "Petugas arsip terautentikasi.";
      show("Login arsip berhasil.");
    })
  );

  $("archive-logout").addEventListener("click", () =>
    run(async () => {
      const { error } = await supabase.auth.signOut({ scope: "local" });
      if (error) throw error;
      show("Berhasil keluar.");
    })
  );

  void run(async () => {
    const { data, error } = await supabase.auth.getSession();
    if (error) throw error;
    if (!data.session) return;

    await requireMember();
    authStatus.textContent = "Petugas arsip terautentikasi.";
  });

  $("archive-kind").addEventListener("change", () => {
    $("archive-pid-row").hidden =
      $("archive-kind").value !== "minutes";
  });


  // Membersihkan konteks arsip ketika registry diganti
  $("archive-registry").addEventListener("change", () => {

    $("archive-id").value = "";
    $("archive-pid").value = "";
    $("archive-file").value = "";

    $("archive-kind").value = "certificate";
    $("archive-pid-row").hidden = true;

    show(
      "Registry arsip berubah. " +
      "Silakan masukkan kembali identitas dokumen."
    );
  });



    function getInput() {
      const version = $("archive-registry").value;
      const id = $("archive-id").value.trim();
      const kind = $("archive-kind").value;

      // Registry wajib dipilih secara eksplisit
      if (version !== "1" && version !== "2") {
        throw new Error(
          "Pilih registry dokumen terlebih dahulu."
        );
      }

      // Memastikan ID aman untuk path penyimpanan
      if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) {
        throw new Error(
          "ID hanya boleh berisi huruf, angka, - dan _."
        );
      }

      // Memastikan jenis dokumen dikenali
      if (kind !== "certificate" && kind !== "minutes") {
        throw new Error("Jenis dokumen tidak valid.");
      }

      // Sertifikat menggunakan PID 0
      // Berita acara menggunakan PID aktual
      const pid = kind === "minutes"
        ? $("archive-pid").value.trim()
        : "0";

      if (kind === "minutes") {
        if (!/^[1-9][0-9]{0,77}$/.test(pid)) {
          throw new Error("Proposal ID tidak valid.");
        }

        const maxUint256 = (1n << 256n) - 1n;

        if (BigInt(pid) > maxUint256) {
          throw new Error("Proposal ID melebihi batas.");
        }
      }

      return {
        version,
        id,
        kind,
        pid
      };
    }


  async function getContext(input) {

    // Menggunakan registry yang dipilih pada arsip
    const contract = getReadContract(input.version);

    // Memastikan jaringan blockchain sesuai
    const network = await rpc.getNetwork();

    if (network.chainId !== BigInt(chainId)) {
      throw new Error(
        "Jaringan blockchain tidak sesuai."
      );
    }

    const address =
      (await contract.getAddress()).toLowerCase();

    // Memastikan kontrak tersedia
    const code = await rpc.getCode(address);

    if (code === "0x") {
      throw new Error(
        `Registry V${input.version} tidak ditemukan.`
      );
    }

    return {
      ...input,
      contract,
      address,
      chain: chainId.toString()
    };
  }

  function pathFor(ctx, hash) {
    return [
      ctx.chain,
      ctx.address,
      ctx.id,
      ctx.kind,
      ctx.pid,
      hash + ".pdf"
    ].join("/");
  }

  async function findEntry(ctx) {
    const { data, error } = await supabase
      .from("archive_entries")
      .select("*")
      .eq("chain_id", ctx.chain)
      .eq("contract_address", ctx.address)
      .eq("certificate_id", ctx.id)
      .eq("kind", ctx.kind)
      .eq("proposal_id", ctx.pid)
      .maybeSingle();

    if (error) throw error;

    return data;
  }

  async function retrieve(ctx, hash) {
    const path = pathFor(ctx, hash);

    const { data, error } =
      await bucket.download(path);

    if (error) throw error;

    return verifyArchivedPdf(ctx, data, hash, sha256File);
  }

  async function readArchivedDocument(input) {
    await requireMember();
    const ctx = await getContext(input);
    const entry = await findEntry(ctx);
    if (!entry) throw new Error("Indeks arsip tidak ditemukan untuk registry, ID, jenis dokumen, dan PID ini.");
    return retrieve(ctx, entry.file_hash);
  }

  // Menyimpan file yang sudah tercatat di blockchain
  $("archive-save").addEventListener("click", () =>
    run(async () => {
      const input = getInput();
      const file = $("archive-file").files[0];

      if (!file || !file.name.toLowerCase().endsWith(".pdf")) {
        throw new Error("Pilih dokumen PDF.");
      }

      if (file.size > 10 * 1024 * 1024) {
        throw new Error("Ukuran PDF maksimal 10 MB.");
      }

      await requireMember();

      const ctx = await getContext(input);
      const hash = (await sha256File(file)).toLowerCase();

      show("Memeriksa hash terhadap blockchain...");

      const status = await validateDocumentHash(ctx, hash);
      const existing = await findEntry(ctx);

      if (existing) {
        if (existing.file_hash !== hash) {
          throw new Error(
            "Indeks arsip sudah ada dengan hash berbeda."
          );
        }

        await retrieve(ctx, hash);
        show("Dokumen sudah diarsipkan. Integritas cocok.");
        return;
      }

      const path = pathFor(ctx, hash);

      const { error: uploadError } =
        await bucket.upload(path, file, {
          upsert: false,
          contentType: "application/pdf",
          cacheControl: "0"
        });

      if (uploadError) {
        // Menangani kemungkinan file sudah terunggah,
        // tetapi metadata belum tersimpan.
        try {
          await retrieve(ctx, hash);
        } catch {
          throw uploadError;
        }
      }

      const { error: insertError } = await supabase
        .from("archive_entries")
        .insert({
          chain_id: ctx.chain,
          contract_address: ctx.address,
          certificate_id: ctx.id,
          kind: ctx.kind,
          proposal_id: ctx.pid,
          file_hash: hash,
          original_name: file.name
        });

      if (insertError) {
        // Jika indeks sudah dibuat oleh operasi lain,
        // pastikan hasilnya tetap cocok.
        const saved = await findEntry(ctx);

        if (!saved || saved.file_hash !== hash) {
          throw insertError;
        }
      }

      show(
        `ARSIP BERHASIL — ${ctx.id}\n` +
        `Status: ${status}`
      );
    })
  );

  // Mencari dan mengunduh arsip berdasarkan ID
  $("archive-download").addEventListener("click", () =>
    run(async () => {
      const input = getInput();

      const { data, status, hash } = await readArchivedDocument(input);

      const objectUrl = URL.createObjectURL(data);
      const link = document.createElement("a");

      link.href = objectUrl;
      link.download =
        `v${input.version}-${input.id}-${input.kind}-${input.pid}.pdf`;

      document.body.appendChild(link);
      link.click();
      link.remove();

      setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);

      show(
        "DOKUMEN BERHASIL DIPULIHKAN. " +
        `Hash cocok dengan blockchain. ${status}\nSHA-256: ${hash}`
      );
    })
  );

  return {
    async readMinutes(version, id, pid) {
      if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) {
        throw new Error("ID ini tidak memenuhi format arsip. Pilih PDF berita acara secara manual.");
      }
      const { data, hash } = await readArchivedDocument({
        version, id, kind: "minutes", pid: pid.toString()
      });
      return { data, hash };
    }
  };
}
