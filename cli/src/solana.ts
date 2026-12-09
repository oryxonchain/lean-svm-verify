import { readFileSync } from "node:fs";
import {
  Connection,
  Keypair,
  PublicKey,
  SYSVAR_CLOCK_PUBKEY,
  SYSVAR_RENT_PUBKEY,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import { ElfHashes, computeElfHashes } from "./hash.js";
import { c, formatBytes, kvCard, railLine, renderProgressBar, section, startSpinner } from "./ui.js";

export const BPF_LOADER_UPGRADEABLE = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
const PROGRAM_ACCOUNT_SPACE = 36;
const PROGRAMDATA_HEADER_SIZE = 45;
const BUFFER_HEADER_SIZE = 37;
const CHUNK_SIZE = 900;
const CHUNK_BATCH = 4;
const BATCH_DELAY_MS = 350;

export function loadKeypair(path: string): Keypair {
  const raw = JSON.parse(readFileSync(path, "utf-8"));
  if (!Array.isArray(raw) || raw.length !== 64) {
    throw new Error(`Invalid Solana keypair file: ${path} (expected 64-byte JSON array)`);
  }
  return Keypair.fromSecretKey(Uint8Array.from(raw));
}

export function deriveProgramDataPda(programId: PublicKey): PublicKey {
  const [pda] = PublicKey.findProgramAddressSync([programId.toBuffer()], BPF_LOADER_UPGRADEABLE);
  return pda;
}

export interface DeployOptions {
  rpcUrl: string;
  keypairPath: string;
  soPath: string;
  programId?: string;
  programKeypairPath?: string;
  maxDataLen?: number;
  reuseBuffer?: string;
  silent?: boolean;
}

export interface DeploySummary {
  mode: "deploy" | "upgrade";
  programId: string;
  programDataPda: string;
  signature: string;
  deployedSlot: bigint;
  localHashes: ElfHashes;
  onChainExactSha256: string;
  onChainTrimmedSha256: string;
  exactMatch: boolean;
  trimmedMatch: boolean;
}

async function sendAndConfirmWithRetry(
  connection: Connection,
  txBuilder: (blockhash: string) => Transaction,
  retries = 3
): Promise<string> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
      const tx = txBuilder(blockhash);
      const sig = await connection.sendRawTransaction(tx.serialize(), { skipPreflight: false });
      const conf = await connection.confirmTransaction(
        { signature: sig, blockhash, lastValidBlockHeight },
        "confirmed"
      );
      if (conf.value.err) {
        throw new Error(`Transaction failed: ${JSON.stringify(conf.value.err)}`);
      }
      return sig;
    } catch (err) {
      lastErr = err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 800 * attempt));
      }
    }
  }
  throw lastErr;
}

export async function deployOrUpgradeProgram(opts: DeployOptions): Promise<DeploySummary> {
  const silent = Boolean(opts.silent);
  const authority = loadKeypair(opts.keypairPath);
  const elfBytes = readFileSync(opts.soPath);
  const localHashes = computeElfHashes(elfBytes);
  const connection = new Connection(opts.rpcUrl, "confirmed");

  let programId: PublicKey;
  let programKeypair: Keypair | undefined;
  if (opts.programKeypairPath) {
    programKeypair = loadKeypair(opts.programKeypairPath);
    programId = programKeypair.publicKey;
  } else if (opts.programId) {
    programId = new PublicKey(opts.programId);
  } else {
    programKeypair = Keypair.generate();
    programId = programKeypair.publicKey;
  }

  const programDataPda = deriveProgramDataPda(programId);
  const existingProgram = await connection.getAccountInfo(programId, "confirmed");
  const isUpgrade = Boolean(existingProgram);

  if (!isUpgrade && !programKeypair) {
    throw new Error(
      `Program ${programId.toBase58()} does not exist on-chain yet. For a first deploy, pass --program-keypair <file> or omit --program-id to generate one.`
    );
  }

  const balBefore = await connection.getBalance(authority.publicKey, "confirmed");
  const bufferSpace = BUFFER_HEADER_SIZE + elfBytes.length;
  const bufferRent = opts.reuseBuffer
    ? 0
    : await connection.getMinimumBalanceForRentExemption(bufferSpace);
  const numChunks = Math.ceil(elfBytes.length / CHUNK_SIZE);
  const estFees = (numChunks + 4) * 5000;

  let extraRent = 0;
  const targetMaxDataLen = opts.maxDataLen ?? Math.max(elfBytes.length * 2, elfBytes.length + 16384);
  if (!isUpgrade) {
    extraRent += await connection.getMinimumBalanceForRentExemption(PROGRAM_ACCOUNT_SPACE);
    extraRent += await connection.getMinimumBalanceForRentExemption(
      PROGRAMDATA_HEADER_SIZE + targetMaxDataLen
    );
  } else {
    const pdInfo = await connection.getAccountInfo(programDataPda, "confirmed");
    if (!pdInfo) {
      throw new Error(`ProgramData PDA ${programDataPda.toBase58()} not found for existing program`);
    }
    const currentCapacity = pdInfo.data.length - PROGRAMDATA_HEADER_SIZE;
    if (elfBytes.length > currentCapacity) {
      const additional = elfBytes.length - currentCapacity + 4096;
      const newRent = await connection.getMinimumBalanceForRentExemption(pdInfo.data.length + additional);
      extraRent += Math.max(0, newRent - pdInfo.lamports);
    }
  }

  const totalNeeded = bufferRent + extraRent + estFees;

  if (!silent) {
    section(isUpgrade ? "Program Upgrade" : "First Program Deploy");
    kvCard([
      ["Authority", authority.publicKey.toBase58()],
      ["Program ID", c.cyan(programId.toBase58())],
      ["ProgramData", programDataPda.toBase58()],
      ["ELF Binary", `${formatBytes(elfBytes.length)} (${localHashes.header.elfClass} ${localHashes.header.sbpfVersion})`],
      ["Trimmed SHA", c.green(localHashes.trimmedSha256)],
      ["Balance", `${(balBefore / 1e9).toFixed(6)} SOL ${c.dim(`(needed ~${(totalNeeded / 1e9).toFixed(6)} SOL)`)}`],
    ]);
  }

  if (balBefore < totalNeeded) {
    throw new Error(
      `Insufficient SOL balance: have ${(balBefore / 1e9).toFixed(6)} SOL, need ~${(totalNeeded / 1e9).toFixed(6)} SOL (buffer rent is refunded on upgrade).`
    );
  }

  if (isUpgrade) {
    const pdInfo = await connection.getAccountInfo(programDataPda, "confirmed");
    const currentCapacity = pdInfo!.data.length - PROGRAMDATA_HEADER_SIZE;
    if (elfBytes.length > currentCapacity) {
      const additional = elfBytes.length - currentCapacity + 4096;
      const spExt = startSpinner(`Extending ProgramData by ${additional} bytes`, silent);
      const extData = Buffer.alloc(8);
      extData.writeUInt32LE(6, 0);
      extData.writeUInt32LE(additional, 4);
      const extIx = new TransactionInstruction({
        programId: BPF_LOADER_UPGRADEABLE,
        keys: [
          { pubkey: programDataPda, isSigner: false, isWritable: true },
          { pubkey: programId, isSigner: false, isWritable: true },
          { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
          { pubkey: authority.publicKey, isSigner: true, isWritable: true },
        ],
        data: extData,
      });
      const extSig = await sendAndConfirmWithRetry(connection, (blockhash) => {
        const tx = new Transaction({ feePayer: authority.publicKey, recentBlockhash: blockhash }).add(extIx);
        tx.sign(authority);
        return tx;
      });
      spExt.succeed(`ProgramData extended (${extSig.slice(0, 12)}...)`);
    }
  }

  // 1. Buffer init
  let bufferPubkey: PublicKey;
  if (opts.reuseBuffer) {
    bufferPubkey = new PublicKey(opts.reuseBuffer);
    if (!silent) railLine(`Reusing buffer ${bufferPubkey.toBase58()}`);
  } else {
    const spBuf = startSpinner("Initializing deploy buffer account", silent);
    const bufferKeypair = Keypair.generate();
    bufferPubkey = bufferKeypair.publicKey;
    const createBufIx = SystemProgram.createAccount({
      fromPubkey: authority.publicKey,
      newAccountPubkey: bufferPubkey,
      lamports: bufferRent,
      space: bufferSpace,
      programId: BPF_LOADER_UPGRADEABLE,
    });
    const initBufData = Buffer.alloc(4);
    initBufData.writeUInt32LE(0, 0);
    const initBufIx = new TransactionInstruction({
      programId: BPF_LOADER_UPGRADEABLE,
      keys: [
        { pubkey: bufferPubkey, isSigner: false, isWritable: true },
        { pubkey: authority.publicKey, isSigner: false, isWritable: false },
      ],
      data: initBufData,
    });
    await sendAndConfirmWithRetry(connection, (blockhash) => {
      const tx = new Transaction({ feePayer: authority.publicKey, recentBlockhash: blockhash })
        .add(createBufIx)
        .add(initBufIx);
      tx.sign(authority, bufferKeypair);
      return tx;
    });
    spBuf.succeed(`Buffer ready (${bufferPubkey.toBase58()})`);
  }

  // 2. Chunked upload with live progress bar
  const chunks: { offset: number; slice: Buffer }[] = [];
  for (let offset = 0; offset < elfBytes.length; offset += CHUNK_SIZE) {
    chunks.push({ offset, slice: elfBytes.subarray(offset, Math.min(offset + CHUNK_SIZE, elfBytes.length)) });
  }
  const spWrite = startSpinner(`Uploading ELF ${renderProgressBar(0, chunks.length)}`, silent);
  for (let b = 0; b < chunks.length; b += CHUNK_BATCH) {
    const batch = chunks.slice(b, b + CHUNK_BATCH);
    await Promise.all(
      batch.map(({ offset, slice }) =>
        sendAndConfirmWithRetry(connection, (blockhash) => {
          const data = Buffer.alloc(16 + slice.length);
          data.writeUInt32LE(1, 0);
          data.writeUInt32LE(offset, 4);
          data.writeBigUInt64LE(BigInt(slice.length), 8);
          slice.copy(data, 16);
          const ix = new TransactionInstruction({
            programId: BPF_LOADER_UPGRADEABLE,
            keys: [
              { pubkey: bufferPubkey, isSigner: false, isWritable: true },
              { pubkey: authority.publicKey, isSigner: true, isWritable: false },
            ],
            data,
          });
          const tx = new Transaction({ feePayer: authority.publicKey, recentBlockhash: blockhash }).add(ix);
          tx.sign(authority);
          return tx;
        })
      )
    );
    const done = Math.min(b + CHUNK_BATCH, chunks.length);
    spWrite.update(`Uploading ELF ${renderProgressBar(done, chunks.length)}`);
    await new Promise((r) => setTimeout(r, BATCH_DELAY_MS));
  }
  spWrite.succeed(`Uploaded ${chunks.length} chunks (${formatBytes(elfBytes.length)})`);

  // 3. Finalize deploy / upgrade
  const spFinal = startSpinner(isUpgrade ? "Submitting Upgrade transaction" : "Submitting DeployWithMaxDataLen", silent);
  let finalSig: string;
  if (!isUpgrade) {
    const progRent = await connection.getMinimumBalanceForRentExemption(PROGRAM_ACCOUNT_SPACE);
    const createProgIx = SystemProgram.createAccount({
      fromPubkey: authority.publicKey,
      newAccountPubkey: programId,
      lamports: progRent,
      space: PROGRAM_ACCOUNT_SPACE,
      programId: BPF_LOADER_UPGRADEABLE,
    });
    const deployData = Buffer.alloc(12);
    deployData.writeUInt32LE(2, 0);
    deployData.writeBigUInt64LE(BigInt(targetMaxDataLen), 4);
    const deployIx = new TransactionInstruction({
      programId: BPF_LOADER_UPGRADEABLE,
      keys: [
        { pubkey: authority.publicKey, isSigner: true, isWritable: true },
        { pubkey: programDataPda, isSigner: false, isWritable: true },
        { pubkey: programId, isSigner: false, isWritable: true },
        { pubkey: bufferPubkey, isSigner: false, isWritable: true },
        { pubkey: SYSVAR_RENT_PUBKEY, isSigner: false, isWritable: false },
        { pubkey: SYSVAR_CLOCK_PUBKEY, isSigner: false, isWritable: false },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        { pubkey: authority.publicKey, isSigner: true, isWritable: false },
      ],
      data: deployData,
    });
    finalSig = await sendAndConfirmWithRetry(connection, (blockhash) => {
      const tx = new Transaction({ feePayer: authority.publicKey, recentBlockhash: blockhash })
        .add(createProgIx)
        .add(deployIx);
      tx.sign(authority, programKeypair!);
      return tx;
    });
  } else {
    const upData = Buffer.alloc(4);
    upData.writeUInt32LE(3, 0);
    const upIx = new TransactionInstruction({
      programId: BPF_LOADER_UPGRADEABLE,
      keys: [
        { pubkey: programDataPda, isSigner: false, isWritable: true },
        { pubkey: programId, isSigner: false, isWritable: true },
        { pubkey: bufferPubkey, isSigner: false, isWritable: true },
        { pubkey: authority.publicKey, isSigner: false, isWritable: true },
        { pubkey: SYSVAR_RENT_PUBKEY, isSigner: false, isWritable: false },
        { pubkey: SYSVAR_CLOCK_PUBKEY, isSigner: false, isWritable: false },
        { pubkey: authority.publicKey, isSigner: true, isWritable: false },
      ],
      data: upData,
    });
    finalSig = await sendAndConfirmWithRetry(connection, (blockhash) => {
      const tx = new Transaction({ feePayer: authority.publicKey, recentBlockhash: blockhash }).add(upIx);
      tx.sign(authority);
      return tx;
    });
  }
  spFinal.succeed(`${isUpgrade ? "Upgrade" : "Deploy"} confirmed (${finalSig.slice(0, 16)}...)`);

  const spCheck = startSpinner("Confirming settled on-chain ProgramData hash", silent);
  await new Promise((r) => setTimeout(r, 3000));
  const settled = await inspectOnChainProgram(opts.rpcUrl, programId.toBase58(), elfBytes.length);
  const exactMatch = settled.exactSha256 === localHashes.exactSha256;
  const trimmedMatch = settled.trimmedSha256 === localHashes.trimmedSha256;
  if (exactMatch && trimmedMatch) {
    spCheck.succeed(`On-chain ELF verified at slot ${settled.deployedSlot.toString()}`);
  } else {
    spCheck.fail("On-chain ELF hash mismatch");
  }

  return {
    mode: isUpgrade ? "upgrade" : "deploy",
    programId: programId.toBase58(),
    programDataPda: programDataPda.toBase58(),
    signature: finalSig,
    deployedSlot: settled.deployedSlot,
    localHashes,
    onChainExactSha256: settled.exactSha256,
    onChainTrimmedSha256: settled.trimmedSha256,
    exactMatch,
    trimmedMatch,
  };
}

export interface OnChainProgramInfo {
  programId: string;
  programDataPda: string;
  deployedSlot: bigint;
  accountBytes: number;
  exactSha256: string;
  trimmedSha256: string;
}

export async function inspectOnChainProgram(
  rpcUrl: string,
  programIdStr: string,
  exactElfLen?: number
): Promise<OnChainProgramInfo> {
  const connection = new Connection(rpcUrl, "confirmed");
  const programId = new PublicKey(programIdStr);
  const programDataPda = deriveProgramDataPda(programId);
  const pdInfo = await connection.getAccountInfo(programDataPda, "confirmed");
  if (!pdInfo || pdInfo.data.length <= PROGRAMDATA_HEADER_SIZE) {
    throw new Error(`ProgramData account not found or empty: ${programDataPda.toBase58()}`);
  }
  const deployedSlot = pdInfo.data.readBigUInt64LE(4);
  const elfSlice = exactElfLen
    ? pdInfo.data.subarray(PROGRAMDATA_HEADER_SIZE, PROGRAMDATA_HEADER_SIZE + exactElfLen)
    : pdInfo.data.subarray(PROGRAMDATA_HEADER_SIZE);
  const hashes = computeElfHashes(elfSlice);
  return {
    programId: programId.toBase58(),
    programDataPda: programDataPda.toBase58(),
    deployedSlot,
    accountBytes: pdInfo.data.length,
    exactSha256: hashes.exactSha256,
    trimmedSha256: hashes.trimmedSha256,
  };
}
