import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { after, describe, it } from "node:test";
import hardhatToolboxViemPlugin from "@nomicfoundation/hardhat-toolbox-viem";
import { createHardhatRuntimeEnvironment } from "hardhat/hre";
import solc from "solc";
import { getAddress, getContract, zeroAddress } from "viem";
import { verifyArchivedPdf } from "../../frontend/src/archive-integrity.js";

const contractNames = ["CertRegistry", "CertRegistryV2"];
const sources = Object.fromEntries(await Promise.all(contractNames.map(async (name) => {
  const file = new URL(`../../contracts/${name}.sol`, import.meta.url);
  return [`${name}.sol`, { content: await readFile(file, "utf8") }];
})));
const compiled = JSON.parse(solc.compile(JSON.stringify({
  language: "Solidity",
  sources,
  settings: { outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } } },
})));
const compileErrors = compiled.errors?.filter(({ severity }) => severity === "error") ?? [];
assert.deepEqual(compileErrors.map(({ formattedMessage }) => formattedMessage), []);

const pdf = await readFile(new URL("../../docs/samples/sertifikat-dummy.pdf", import.meta.url));
function hash(bytes) {
  return `0x${createHash("sha256").update(bytes).digest("hex")}`;
}
const certificateHash = hash(pdf);
const minutesPdf = Buffer.concat([pdf, Buffer.from("\n% Berita acara uji\n")]);
const changedHash = hash(minutesPdf);
const id = "SIGNUM-REGRESSION-01";

const { network } = await createHardhatRuntimeEnvironment({
  plugins: [hardhatToolboxViemPlugin],
  networks: { hardhatMainnet: { type: "edr-simulated", chainType: "l1" } },
});
const connection = await network.create({ network: "hardhatMainnet" });
after(() => connection.close());
const { viem } = connection;
const client = await viem.getPublicClient();
const [issuer, approver, governance, outsider] = await viem.getWalletClients();

async function deploy(name, args) {
  const artifact = compiled.contracts[`${name}.sol`][name];
  const transaction = await issuer.deployContract({
    abi: artifact.abi,
    bytecode: `0x${artifact.evm.bytecode.object}`,
    args,
  });
  const receipt = await client.waitForTransactionReceipt({ hash: transaction });
  assert.equal(receipt.status, "success");
  return getContract({
    abi: artifact.abi,
    address: receipt.contractAddress,
    client: { public: client, wallet: issuer },
  });
}

const roleAddresses = [issuer.account.address, approver.account.address];
for (const name of contractNames) {
  describe(name, () => {
    const args = name === "CertRegistryV2" ? [...roleAddresses, governance.account.address] : roleAddresses;
    const deployRegistry = () => deploy(name, args);

    it("verifies actual PDF bytes and detects altered or missing documents", async () => {
      const registry = await deployRegistry();
      assert.deepEqual(await registry.read.check([id, certificateHash]), [false, false, false, zeroAddress]);
      await registry.write.issue([id, certificateHash]);
      assert.deepEqual(await registry.read.check([id, certificateHash]), [true, true, false, getAddress(issuer.account.address)]);
      assert.deepEqual(await registry.read.check([id, changedHash]), [true, false, false, getAddress(issuer.account.address)]);
    });

    it("rejects unauthorized issuance, duplicate IDs, and empty input", async () => {
      const registry = await deployRegistry();
      await viem.assertions.revertWith(registry.write.issue([id, certificateHash], { account: outsider.account }), "Only issuer A");
      await viem.assertions.revertWith(registry.write.issue(["", certificateHash]), "ID is empty");
      await registry.write.issue([id, certificateHash]);
      await viem.assertions.revertWith(registry.write.issue([id, changedHash]), "ID already used");
    });

    it("keeps the certificate active while pending and after rejection", async () => {
      const registry = await deployRegistry();
      await registry.write.issue([id, certificateHash]);
      await registry.write.proposeRevoke([id, changedHash]);
      const pid = await registry.read.pendingProposalId([id]);
      assert.ok(pid > 0n);
      assert.deepEqual(await registry.read.revokeProposals([id, pid]), [changedHash, 1]);
      assert.equal((await registry.read.check([id, certificateHash]))[2], false);
      assert.equal(await registry.read.pendingProposalId([id]), pid);
      await viem.assertions.revertWith(registry.write.reviewRevoke([id, pid, true]), "Only approver B");
      await registry.write.reviewRevoke([id, pid, false], { account: approver.account });
      assert.deepEqual(await registry.read.revokeProposals([id, pid]), [changedHash, 3]);
      assert.equal(await registry.read.pendingProposalId([id]), 0n);
      assert.equal((await registry.read.check([id, certificateHash]))[2], false);
    });

    it("approves only the current proposal and keeps original hash verifiable", async () => {
      const registry = await deployRegistry();
      await registry.write.issue([id, certificateHash]);
      await registry.write.proposeRevoke([id, changedHash]);
      const oldPid = await registry.read.pendingProposalId([id]);
      await registry.write.reviewRevoke([id, oldPid, false], { account: approver.account });
      await registry.write.proposeRevoke([id, changedHash]);
      const pid = await registry.read.pendingProposalId([id]);
      assert.ok(pid > oldPid);
      await viem.assertions.revertWith(registry.write.reviewRevoke([id, oldPid, true], { account: approver.account }), "Proposal is not pending");
      await registry.write.reviewRevoke([id, pid, true], { account: approver.account });
      assert.deepEqual(await registry.read.revokeProposals([id, pid]), [changedHash, 2]);
      assert.deepEqual(await registry.read.check([id, certificateHash]), [true, true, true, getAddress(issuer.account.address)]);
    });

    it("checks recovered certificate bytes against the index and the actual registry", async () => {
      const registry = await deployRegistry();
      await registry.write.issue([id, certificateHash]);
      const context = {
        id, kind: "certificate", pid: "0",
        contract: { check: (...args) => registry.read.check(args) },
      };
      const recovered = await verifyArchivedPdf(context, pdf, certificateHash, hash);
      assert.equal(recovered.status, "VALID");
      assert.equal(recovered.hash, certificateHash);
      await assert.rejects(verifyArchivedPdf(context, minutesPdf, certificateHash, hash), /Integritas file arsip gagal/);
      await assert.rejects(verifyArchivedPdf(context, minutesPdf, changedHash, hash), /Hash PDF tidak cocok/);
    });

    it("recovers only the minutes associated with the selected proposal", async () => {
      const registry = await deployRegistry();
      await registry.write.issue([id, certificateHash]);
      await registry.write.proposeRevoke([id, changedHash]);
      const pid = await registry.read.pendingProposalId([id]);
      const context = {
        id, kind: "minutes", pid,
        contract: { revokeProposals: (...args) => registry.read.revokeProposals(args) },
      };
      const recovered = await verifyArchivedPdf(context, minutesPdf, changedHash, hash);
      assert.equal(recovered.status, "Status proposal: 1");
      assert.equal(recovered.hash, changedHash);
      await assert.rejects(verifyArchivedPdf(context, pdf, certificateHash, hash), /Hash berita acara tidak cocok/);
      await assert.rejects(verifyArchivedPdf({ ...context, pid: pid + 1n }, minutesPdf, changedHash, hash), /Proposal tidak ditemukan/);
    });
  });
}

describe("Registry V2 governance", () => {
  const deployRegistry = () => deploy("CertRegistryV2", [...roleAddresses, governance.account.address]);

  it("rotates roles while preserving historical issuer and proposer", async () => {
    const registry = await deployRegistry();
    await registry.write.issue([id, certificateHash]);
    await registry.write.proposeRevoke([id, changedHash]);
    const pid = await registry.read.pendingProposalId([id]);
    await viem.assertions.revertWith(registry.write.setRoles([outsider.account.address, issuer.account.address]), "Only governance");
    await registry.write.setRoles([outsider.account.address, issuer.account.address], { account: governance.account });
    assert.equal(await registry.read.issuerA(), getAddress(outsider.account.address));
    assert.equal(await registry.read.approverB(), getAddress(issuer.account.address));
    assert.equal(await registry.read.proposalProposer([id, pid]), getAddress(issuer.account.address));
    assert.equal((await registry.read.check([id, certificateHash]))[3], getAddress(issuer.account.address));
    await viem.assertions.revertWith(registry.write.issue(["NEW", certificateHash]), "Only issuer A");
    await viem.assertions.revertWith(registry.write.reviewRevoke([id, pid, true]), "Proposer cannot review own proposal");
  });

  it("lets only Governance cancel the current proposal and reopens filing", async () => {
    const registry = await deployRegistry();
    await registry.write.issue([id, certificateHash]);
    await registry.write.proposeRevoke([id, changedHash]);
    const pid = await registry.read.pendingProposalId([id]);
    await viem.assertions.revertWith(registry.write.cancelPending([id, pid]), "Only governance");
    await registry.write.cancelPending([id, pid], { account: governance.account });
    assert.deepEqual(await registry.read.revokeProposals([id, pid]), [changedHash, 4]);
    assert.equal(await registry.read.pendingProposalId([id]), 0n);
    assert.equal((await registry.read.check([id, certificateHash]))[2], false);
    await registry.write.proposeRevoke([id, changedHash]);
    assert.ok((await registry.read.pendingProposalId([id])) > pid);
  });
});
