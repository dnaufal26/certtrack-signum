
import { createClient } from "@supabase/supabase-js";

export function initArchive({
  getReadContract,
  sha256File,
  chainId,
  rpc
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

    return;
  }

  const supabase = createClient(url, key);
  const bucket = supabase.storage.from("certificates");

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

    if (error || !user) {
      throw new Error("Silakan login sebagai petugas arsip.");
    }

    const { data, error: memberError } = await supabase
      .from("archive_members")
      .select("user_id")
      .eq("user_id", user.id)
      .maybeSingle();

    if (memberError) throw memberError;

    if (!data) {
      throw new Error("Akun tidak memiliki akses arsip.");
    }

    return user;
  }

  $("archive-login").addEventListener("click", () =>
    run(async () => {
      const { error } =
        await supabase.auth.signInWithPassword({
          email: $("archive-email").value.trim(),
          password: $("archive-password").value
        });

      $("archive-password").value = "";

      if (error) throw error;

      try {
        const user = await requireMember();

        $("archive-auth-status").textContent =
          `Petugas terautentikasi: ${user.email}`;

        show("Login arsip berhasil.");
      } catch (error) {
        await supabase.auth.signOut();

        $("archive-auth-status").textContent =
          "Akses arsip tidak diizinkan.";

        throw error;
      }
    })
  );

  $("archive-logout").addEventListener("click", () =>
    run(async () => {
      const { error } = await supabase.auth.signOut();

      if (error) throw error;

      $("archive-auth-status").textContent =
        "Belum login ke arsip.";

      show("Berhasil keluar.");
    })
  );

  void run(async () => {
    const { data, error } = await supabase.auth.getSession();
    if (error) throw error;
    if (!data.session) return;

    try {
      const user = await requireMember();
      $("archive-auth-status").textContent =
        `Petugas terautentikasi: ${user.email}`;
    } catch (error) {
      await supabase.auth.signOut();
      $("archive-auth-status").textContent = "Akses arsip tidak diizinkan.";
      throw error;
    }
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

  // Memastikan dokumen benar-benar cocok dengan blockchain
  async function validateHash(ctx, hash) {
    if (ctx.kind === "certificate") {
      const [exists, matches, revoked] =
        await ctx.contract.check(ctx.id, hash);

      if (!exists) {
        throw new Error("Sertifikat belum terdaftar.");
      }

      if (!matches) {
        throw new Error("Hash PDF tidak cocok.");
      }

      return revoked
        ? "DICABUT"
        : "VALID";
    }

    const [baHash, status] =
      await ctx.contract.revokeProposals(
        ctx.id, BigInt(ctx.pid)
      );

    if (status === 0n) {
      throw new Error("Proposal tidak ditemukan.");
    }

    if (baHash.toLowerCase() !== hash.toLowerCase()) {
      throw new Error("Hash berita acara tidak cocok.");
    }

    return `Status proposal: ${status}`;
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

    const actualHash = await sha256File(data);

    if (actualHash.toLowerCase() !== hash.toLowerCase()) {
      throw new Error("Integritas file arsip gagal.");
    }

    const status = await validateHash(ctx, actualHash);

    return { data, status };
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

      const status = await validateHash(ctx, hash);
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

      await requireMember();

      const ctx = await getContext(input);
      const entry = await findEntry(ctx);

      if (!entry) {
        throw new Error(
          `Indeks arsip belum ditemukan.\n` +
          `Registry: V${ctx.version}\n` +
          `Chain ID: ${ctx.chain}\n` +
          `Contract: ${ctx.address}\n` +
          `ID: ${ctx.id}`
        );
      }

      const { data, status } =
        await retrieve(ctx, entry.file_hash);

      const objectUrl = URL.createObjectURL(data);
      const link = document.createElement("a");

      link.href = objectUrl;
      link.download =
       `v${ctx.version}-${ctx.id}-${ctx.kind}-${ctx.pid}.pdf`;

      document.body.appendChild(link);
      link.click();
      link.remove();

      setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);

      show(
        "DOKUMEN BERHASIL DIPULIHKAN. " +
        `Hash cocok dengan blockchain. ${status}`
      );
    })
  );
}
