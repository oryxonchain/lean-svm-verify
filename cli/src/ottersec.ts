import {
  Connection,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import { deriveProgramDataPda, loadKeypair } from "./solana.js";
import { c, kvCard, section, startSpinner } from "./ui.js";

export const OTTER_VERIFY_PROGRAM_ID = new PublicKey("verifycLy8mB96wd9wqq3WDXQwM4oU6r42Th37Db9fC");
export const SOLANA_VERIFY_CLI_VERSION = "0.6.1";
const OTTER_INIT_DISC = Buffer.from([175, 175, 109, 31, 13, 152, 155, 237]);
const OTTER_UPDATE_DISC = Buffer.from([219, 200, 88, 176, 158, 63, 253, 127]);

export function borshString(s: string): Buffer {
  const bytes = Buffer.from(s, "utf-8");
  const len = Buffer.alloc(4);
  len.writeUInt32LE(bytes.length, 0);
  return Buffer.concat([len, bytes]);
}

export function borshVecString(arr: string[]): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32LE(arr.length, 0);
  return Buffer.concat([len, ...arr.map(borshString)]);
}

export function deriveOtterPda(signer: PublicKey, programId: PublicKey): PublicKey {
  const [pda] = PublicKey.findProgramAddressSync(
    [Buffer.from("otter_verify"), signer.toBuffer(), programId.toBuffer()],
    OTTER_VERIFY_PROGRAM_ID
  );
  return pda;
}

export function buildOtterVerifyIxData(params: {
  isUpdate: boolean;
  gitUrl: string;
  commit: string;
  libraryName: string;
  baseImage: string;
  deployedSlot: bigint;
  cliVersion?: string;
}): Buffer {
  const disc = params.isUpdate ? OTTER_UPDATE_DISC : OTTER_INIT_DISC;
  const slotBuf = Buffer.alloc(8);
  slotBuf.writeBigUInt64LE(params.deployedSlot, 0);
  const args = ["--library-name", params.libraryName, "--base-image", params.baseImage];
  return Buffer.concat([
    disc,
    borshString(params.cliVersion || SOLANA_VERIFY_CLI_VERSION),
    borshString(params.gitUrl),
    borshString(params.commit),
    borshVecString(args),
    slotBuf,
  ]);
}

export interface VerifyRemoteOptions {
  rpcUrl: string;
  keypairPath: string;
  programId: string;
  gitUrl: string;
  commit: string;
  libraryName: string;
  baseImage: string;
  noPoll?: boolean;
  silent?: boolean;
  apiBase?: string;
}

export interface VerifyRemoteResult {
  pda: string;
  pdaTx: string;
  requestId?: string;
  isVerified?: boolean;
  onChainHash?: string;
  executableHash?: string;
}

export async function verifyOnOtterSec(opts: VerifyRemoteOptions): Promise<VerifyRemoteResult> {
  const silent = Boolean(opts.silent);
  const apiBase = (opts.apiBase || "https://verify.osec.io").replace(/\/$/, "");
  const signer = loadKeypair(opts.keypairPath);
  const programId = new PublicKey(opts.programId);
  const programDataPda = deriveProgramDataPda(programId);
  const connection = new Connection(opts.rpcUrl, "confirmed");

  const pdInfo = await connection.getAccountInfo(programDataPda, "confirmed");
  if (!pdInfo) {
    throw new Error(`ProgramData PDA not found: ${programDataPda.toBase58()}`);
  }
  const deployedSlot = pdInfo.data.readBigUInt64LE(4);
  const pda = deriveOtterPda(signer.publicKey, programId);
  const existing = await connection.getAccountInfo(pda, "confirmed");

  if (!silent) {
    section("OtterSec Remote Verification");
    kvCard([
      ["Program ID", c.cyan(programId.toBase58())],
      ["Signer", signer.publicKey.toBase58()],
      ["Deployed Slot", deployedSlot.toString()],
      ["Repository", `${opts.gitUrl} @ ${c.bold(opts.commit)}`],
      ["Base Image", opts.baseImage],
      ["Otter PDA", pda.toBase58()],
    ]);
  }

  const spPda = startSpinner(existing ? "Updating on-chain OtterSec PDA" : "Initializing on-chain OtterSec PDA", silent);
  const ixData = buildOtterVerifyIxData({
    isUpdate: Boolean(existing),
    gitUrl: opts.gitUrl,
    commit: opts.commit,
    libraryName: opts.libraryName,
    baseImage: opts.baseImage,
    deployedSlot,
  });

  const ix = new TransactionInstruction({
    programId: OTTER_VERIFY_PROGRAM_ID,
    keys: [
      { pubkey: pda, isSigner: false, isWritable: true },
      { pubkey: signer.publicKey, isSigner: true, isWritable: false },
      { pubkey: programId, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: ixData,
  });

  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: signer.publicKey, recentBlockhash: blockhash }).add(ix);
  tx.sign(signer);
  const pdaTx = await connection.sendRawTransaction(tx.serialize(), { skipPreflight: false });
  const conf = await connection.confirmTransaction(
    { signature: pdaTx, blockhash, lastValidBlockHeight },
    "confirmed"
  );
  if (conf.value.err) {
    spPda.fail("OtterSec PDA transaction failed");
    throw new Error(`OtterSec PDA update failed: ${JSON.stringify(conf.value.err)}`);
  }
  spPda.succeed(`OtterSec PDA updated (${pdaTx.slice(0, 16)}...)`);

  const spSubmit = startSpinner(`Submitting job to ${apiBase}/verify-with-signer`, silent);
  const resp = await fetch(`${apiBase}/verify-with-signer`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "User-Agent": `solana-verify/${SOLANA_VERIFY_CLI_VERSION}`,
    },
    body: JSON.stringify({
      program_id: programId.toBase58(),
      signer: signer.publicKey.toBase58(),
      repository: "",
      commit_hash: "",
    }),
  });
  const text = await resp.text();
  if (!resp.ok) {
    spSubmit.fail(`OtterSec HTTP ${resp.status}`);
    throw new Error(`OtterSec HTTP ${resp.status}: ${text}`);
  }
  const parsed = JSON.parse(text);
  const requestId: string | undefined = parsed.request_id;
  spSubmit.succeed(requestId ? `Build queued (job ${requestId})` : "Build queued");

  if (!requestId || opts.noPoll) {
    return { pda: pda.toBase58(), pdaTx, requestId };
  }

  if (!silent) {
    kvCard([
      ["Job URL", c.cyan(`${apiBase}/job/${requestId}`)],
      ["Logs URL", c.cyan(`${apiBase}/logs/${requestId}`)],
    ]);
  }

  const spPoll = startSpinner(`Building inside ${opts.baseImage} (poll #1)`, silent);
  for (let i = 0; i < 90; i++) {
    await new Promise((r) => setTimeout(r, 10_000));
    const jobRes = await fetch(`${apiBase}/job/${requestId}`, {
      headers: { "User-Agent": `solana-verify/${SOLANA_VERIFY_CLI_VERSION}` },
    });
    const job = (await jobRes.json()) as any;
    spPoll.update(`Remote verification ${job.status} (poll #${i + 1})`);
    if (job.status === "completed" || job.status === "failed") {
      const statusRes = await fetch(`${apiBase}/status/${programId.toBase58()}`);
      const statusJson = (await statusRes.json()) as any;
      if (job.status !== "completed" || !statusJson.is_verified) {
        spPoll.fail("Verification mismatch");
        const logRes = await fetch(`${apiBase}/logs/${requestId}`);
        const logTail = (await logRes.text()).slice(-3000);
        throw new Error(
          `OtterSec verification failed (is_verified=${statusJson.is_verified}, on_chain=${statusJson.on_chain_hash}, built=${statusJson.executable_hash}).\n--- Log tail ---\n${logTail}`
        );
      }
      spPoll.succeed(`Verified on OtterSec (hash ${statusJson.on_chain_hash.slice(0, 16)}...)`);
      return {
        pda: pda.toBase58(),
        pdaTx,
        requestId,
        isVerified: true,
        onChainHash: statusJson.on_chain_hash,
        executableHash: statusJson.executable_hash,
      };
    }
  }
  spPoll.fail("Timed out waiting for OtterSec job");
  throw new Error(`Timed out waiting for OtterSec job ${requestId}`);
}
