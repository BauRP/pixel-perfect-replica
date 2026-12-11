#!/usr/bin/env node
/**
 * Fail-closed local music bundle gate: Fermata/MNN and a licensed renderer are
 * never accepted just because files happen to exist. Nothing is downloaded.
 * A missing bundle is allowed because the current APK is shell-only.
 *
 * This verifies declared hashes, file inventory and license evidence
 * completeness. It does NOT independently prove copyright ownership,
 * model compatibility or actual audio generation.
 */
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, readdirSync, mkdirSync, copyFileSync, createReadStream, openSync, readSync, closeSync } from "node:fs";
import { join, resolve, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { requireReviewedVelocityCalibration, reviewedDecoderStatus } from "./fermata-velocity-review.mjs";

const root = resolve("offline-music");
const manifestFile = join(root, "manifest.json");
const requiredRoles = new Set(["model", "tokenizer", "mnn-arm64", "synth-arm64", "soundbank", "notice"]);
const binaryRoles = new Set(["mnn-arm64", "synth-arm64"]);
const shaPattern = /^[a-f0-9]{64}$/;
const safePath = value => typeof value === "string" &&
  value.length > 0 && value.length <= 240 &&
  !value.includes("\\") && !value.includes(":") &&
  value.split("/").every(part => part !== "" && part !== "." && part !== "..") &&
  !value.startsWith("/");

function walk(folder) {
  return readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
    const path = join(folder, entry.name);
    if (entry.isSymbolicLink()) throw Error("Music bundle contains symlink: " + path);
    if (entry.isDirectory()) return walk(path);
    if (!entry.isFile()) throw Error("Unsupported music bundle entry: " + path);
    return [relative(root, path).split(sep).join("/")];
  });
}

function fail(reason) { throw new Error("Offline music package: " + reason); }
const requireComplete = process.argv.includes("--require-complete");
const privateTest=process.argv.includes("--private-test") || process.env.SOUNDWORLD_PRIVATE_MUSIC_TEST==="1";
const args = process.argv.slice(2).filter(a=>a!=="--require-complete"&&a!=="--private-test");
if (args.length!==0 && (args.length!==2 || args[0]!=="--stage" || !args[1]))
  fail("use [--stage ANDROID_APP_MAIN_DIRECTORY] [--require-complete]");
const targetIndex = args.length===2 ? 0 : -1;

if (!existsSync(root)) {
  if (requireComplete) fail("Complete reviewed offline music bundle is required; cannot publish a shell as a music-ready APK");
  if (targetIndex !== -1) console.log("SHELL_ONLY: No optional Fermata bundle to stage");
  else console.log("SHELL_ONLY: Music weights, tokenizer and synthesizer are not installed");
  process.exit(0);
}
if (lstatSync(root).isSymbolicLink()) fail("music bundle root symlink forbidden");
if (!existsSync(manifestFile)) fail("files exist but manifest.json is missing");
if (lstatSync(manifestFile).isSymbolicLink()) fail("manifest symlink forbidden");
const manifestRaw=readFileSync(manifestFile);
const manifest = JSON.parse(manifestRaw.toString("utf8"));
if(privateTest){
  const expected=readFileSync(fileURLToPath(new URL("../docs/fermata-license-review/recovered-run-9/owner-private-test-manifest.json",import.meta.url)));
  if(!expected.equals(manifestRaw)||manifest.reviewScope!=="owner-authorized-private-test"||
     manifest.independentReviewVerified!==false||manifest.publicDistributionApproved!==false||manifest.productionApproved!==false)
    fail("private test requires exact owner-authorized manifest");
}else if(manifest.reviewScope!==undefined&&manifest.reviewScope!==null)
  fail("private music test manifest cannot be used for distribution");
if (manifest.schemaVersion !== 1 ||
    manifest.model !== "haster/Fermata-0.2B-v1" ||
    manifest.runtime !== "Alibaba/MNN" ||
    typeof manifest.reviewedBy !== "string" || !manifest.reviewedBy.trim() ||
    !/^\d{4}-\d{2}-\d{2}$/.test(manifest.reviewedAt) ||
    !Array.isArray(manifest.files) || manifest.files.length < 6 || manifest.files.length > 128)
  fail("missing pinned model/runtime, manifest review or complete asset inventory");

const allowedLicenses=["Apache-2.0","MIT","Apache-2.0 AND MIT","Apache-2.0 WITH LLVM-exception","Apache-2.0 AND Apache-2.0 WITH LLVM-exception","MIT AND Apache-2.0 WITH LLVM-exception","Apache-2.0 AND MIT AND Apache-2.0 WITH LLVM-exception","BSD-3-Clause","Apache-2.0 AND BSD-3-Clause","MIT AND BSD-3-Clause","Apache-2.0 AND MIT AND BSD-3-Clause","Apache-2.0 WITH LLVM-exception AND BSD-3-Clause","Apache-2.0 AND Apache-2.0 WITH LLVM-exception AND BSD-3-Clause","MIT AND Apache-2.0 WITH LLVM-exception AND BSD-3-Clause","Apache-2.0 AND MIT AND Apache-2.0 WITH LLVM-exception AND BSD-3-Clause"];
const allowedBaseLicenses=["Apache-2.0","MIT","Apache-2.0 WITH LLVM-exception","BSD-3-Clause"];
const noticeSizeLimit=path=>["licenses/NDK_NOTICE","licenses/NDK_TOOLCHAIN_NOTICE"].includes(path)?2_000_000:500_000;
const terms=license=>license.split(" AND ");
const roleSet = new Set(), listed = new Set(), noticePaths = new Map();
let totalBytes = 0;
for (const item of manifest.files) {
  if (!item || !safePath(item.path) || listed.has(item.path)) fail("unsafe or duplicate bundle path");
  listed.add(item.path);
  if (!requiredRoles.has(item.role)) fail("unknown artifact role " + item.role);
  roleSet.add(item.role);
  if (!allowedLicenses.includes(item.license) ||
      typeof item.owner !== "string" || !item.owner.trim() ||
      typeof item.sourceUrl !== "string" || !item.sourceUrl.startsWith("https://") ||
      !shaPattern.test(item.sha256) ||
      !Number.isSafeInteger(item.sizeBytes) || item.sizeBytes < 1)
    fail("incomplete authorized license provenance for " + item.path);
  if (binaryRoles.has(item.role)) {
    if (!/^lib[A-Za-z0-9_]+\.so$/.test(item.path)) fail("JNI lib filename must be libNAME.so");
  } else if (item.path.endsWith(".so")) fail("shared libraries must use native-arm64 role");
  if (item.role !== "notice" && !safePath(item.noticePath))
    fail("every binary/data artifact needs a local license evidence file");
  const file = resolve(root, item.path);
  if (!file.startsWith(root + sep) || !existsSync(file) || !lstatSync(file).isFile())
    fail("missing local artifact " + item.path);
  const size = lstatSync(file).size;
  if (size !== item.sizeBytes) fail("wrong file size for " + item.path);
  if (binaryRoles.has(item.role)) {
    // Verify the actual Android ABI. A renamed x86 ELF is not arm64-v8a.
    const header = Buffer.alloc(20);
    const fd = openSync(file, "r");
    let count;
    try { count = readSync(fd, header, 0, header.length, 0); }
    finally { closeSync(fd); }
    if (count !== 20 || header[0] !== 0x7f ||
        header.toString("ascii", 1, 4) !== "ELF" ||
        header[4] !== 2 || header[5] !== 1 ||
        header.readUInt16LE(16) !== 3 || header.readUInt16LE(18) !== 183)
      fail("JNI shared library is not an arm64-v8a ELF: " + item.path);
  }
  if (item.role === "notice") {
    if (size > noticeSizeLimit(item.path)) fail("unreasonably large license evidence file");
    const licenseText = readFileSync(file, "utf8");
    // Exact original model card and modification attribution are part of the
    // pinned private evidence; neither is a new license grant.
    const privateSupportingNotice=privateTest&&item.license==="Apache-2.0"&&
      ((item.path==="licenses/FERMATA_UPSTREAM_README.md"&&item.sha256==="4903fa6a6796a8a5a11423712ef906184e3592d945e6b14d83be76c2767ec7ff")||
       (item.path==="licenses/MNN_TEXT_ONLY_MODIFICATIONS.txt"&&item.sha256==="e029f062c858246a4b06ea27f736712a598738fbb2fb56e6cfd080389106595a"));
    if (!privateSupportingNotice && terms(item.license).some(term=>term==="Apache-2.0"||term==="Apache-2.0 WITH LLVM-exception") && !/Apache License,?\s*Version 2\.0/i.test(licenseText) &&
        !/SPDX-License-Identifier:\s*Apache-2\.0/i.test(licenseText))
      fail("license evidence does not identify Apache-2.0: " + item.path);
    const normalized=licenseText.toLowerCase().replace(/\s+/g," ");
    if (terms(item.license).includes("MIT") &&
        (!normalized.includes("permission is hereby granted") || !normalized.includes("free of charge") ||
         !normalized.includes("the software is provided") || !normalized.includes("as is") || !normalized.includes("copyright")))
      fail("license evidence does not contain MIT terms: " + item.path);
    if (terms(item.license).includes("Apache-2.0 WITH LLVM-exception") &&
        (!normalized.includes("llvm exceptions to the apache 2.0 license") ||
         !normalized.includes("embedded into an object form") ||
         !normalized.includes("with respect to the combined software")))
      fail("license evidence does not contain LLVM exception terms: " + item.path);
    if (terms(item.license).includes("BSD-3-Clause")) {
      const bsd=licenseText.replace(/^\s*(?:\/\/|\*)\s?/gm,"").toLowerCase().replace(/\s+/g," ");
      const required=["copyright","redistribution and use in source and binary forms","redistributions of source code must retain","redistributions in binary form must reproduce","may be used to endorse or promote","disclaimer","as is"];
      if (!required.every(marker=>bsd.includes(marker)))
        fail("license evidence does not contain BSD-3-Clause terms: " + item.path);
    }
    noticePaths.set(item.path,item.license);
  }
  totalBytes += size;
  if (totalBytes > 900_000_000) fail("music bundle exceeds 900 MB budget");
  // Fermata weights can be hundreds of MB. Hash incrementally instead of
  // loading each entire model/soundbank into the Node.js heap during CI.
  const digest = createHash("sha256");
  for await (const chunk of createReadStream(file)) digest.update(chunk);
  if (digest.digest("hex") !== item.sha256)
    fail("wrong SHA256 for " + item.path);
}
for (const role of requiredRoles) if (!roleSet.has(role)) fail("missing required role: " + role);
// Every bundle actually installed into an APK must satisfy the full runtime
// contract. A missing optional bundle is still allowed for diagnostic APKs.
if (requireComplete || targetIndex !== -1) {
  const expected = [
    ["model/config.json","model"],["model/llm_config.json","model"],
    ["model/llm.mnn","model"],["model/llm.mnn.weight","model"],
    ["model/tokenizer.txt","model"],
    ["tokenizer/vocab.json","tokenizer"],
    ["tokenizer/bpe.json","tokenizer"],["tokenizer/codec.json","tokenizer"],
    ["libsoundworld_fermata_mnn.so","mnn-arm64"],
    ["libsoundworld_sonivox.so","synth-arm64"],
    ["instruments/sonivox-embedded-bank.json","soundbank"],
  ];
  for (const [path,role] of expected)
    if(!manifest.files.some(item=>item.path===path && item.role===role))
      fail("missing runtime-required artifact "+path);
  const exactRoles=new Set(["mnn-arm64","synth-arm64","tokenizer","soundbank"]);
  for (const item of manifest.files) {
    if(exactRoles.has(item.role)&&!expected.some(([path,role])=>path===item.path&&role===item.role))
      fail("unexpected reviewed runtime artifact: "+item.path);
    if (item.role==="model"&&!/^model\/[A-Za-z0-9_.-]+$/.test(item.path))
      fail("invalid local model filename: "+item.path);
    if (item.role==="notice"&&(/^(model|tokenizer|instruments)\//.test(item.path)||item.path.endsWith(".so")))
      fail("notice cannot occupy a runtime artifact path");
  }
  // Actual wavetable is compiled into Sonivox, not a separate runtime bank.
  // Evidence binds its source revision to the independently reviewed library.
  const bank=manifest.files.find(item=>item.path==="instruments/sonivox-embedded-bank.json");
  const synth=manifest.files.find(item=>item.path==="libsoundworld_sonivox.so");
  if(bank.sizeBytes>4096||manifest.files.filter(item=>item.role==="soundbank").length!==1)
    fail("unexpected embedded bank evidence inventory");
  const embedded=JSON.parse(readFileSync(join(root,bank.path),"utf8"));
  if(embedded.schemaVersion!==1||embedded.embedded!==true||
     embedded.revision!=="d07f6b355fbdfe79d60f0cb9192cbd8a317737e7"||
     embedded.sourcePath!=="arm-wt-22k/lib_src/wt_22khz.c"||
     embedded.sourceSha256!=="785f4f25f13d050e998ed746e5c8fb4b9eaa3135907032e6a43ba48e70e2e64f"||
     embedded.librarySha256!==synth.sha256||embedded.license!=="Apache-2.0")
    fail("embedded Sonivox bank evidence differs from reviewed library");
  const bpe=manifest.files.find(item=>item.path==="tokenizer/bpe.json");
  if(bpe.sha256!=="edd9083af2f7c4aa34efdd0df41ef46c8f424db34d35522d7107c489a6ea1a09")
    fail("original BPE revision differs");
  const codecFile=join(root,"tokenizer/codec.json");
  if(lstatSync(codecFile).size>4*1024*1024)fail("oversized codec descriptor");
  const codecBytes=readFileSync(codecFile);
  const codec=JSON.parse(codecBytes.toString("utf8"));
  const review=manifest.decoderReview;
  if(codec.decoderStatus==="verified-original"||codec.decoderStatus==="verified-compatible-v1"){
    if(codec.decoderStatus!==reviewedDecoderStatus(manifest))fail("decoder status differs from reviewed velocity profile");
    const item=manifest.files.find(item=>item.path==="tokenizer/codec.json");
    if(!review||review.schemaVersion!==1||
       typeof review.reviewedBy!=="string"||!review.reviewedBy.trim()||
       typeof review.reviewedAt!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(review.reviewedAt)||
       !["originalCodecSha256","reviewedCodecSha256","reviewedVelocityReportSha256","reviewedBuildEvidenceSha256"].every(key=>typeof review[key]==="string"&&shaPattern.test(review[key]))||
       review.reviewedVelocityReportSha256!==manifest.velocityCalibration?.reviewedReportSha256||
       review.reviewedBuildEvidenceSha256!==manifest.reviewedBuildEvidenceSha256||
       review.originalCodecSha256===review.reviewedCodecSha256||
       item?.sha256!==review.reviewedCodecSha256||item?.sizeBytes!==codecBytes.length||
       createHash("sha256").update(codecBytes).digest("hex")!==review.reviewedCodecSha256)
      fail("independent exact decoder descriptor review required");
  }else if(review!==undefined&&review!==null)fail("reviewed decoder descriptor is not verified-original");
  const originalVocab=manifest.files.find(item=>item.path==="tokenizer/vocab.json");
  if(originalVocab.sha256!=="40ac92aa8a3683693e2bf725d46cf8a4825221185ed29a7fcec550deacf81224")
    fail("original vocabulary revision differs");
  const vocabDocument=JSON.parse(readFileSync(join(root,"tokenizer/vocab.json"),"utf8"));
  const vocab=vocabDocument.model?.vocab??vocabDocument.vocab??vocabDocument;
  if(codec.schemaVersion!==1||codec.model!==manifest.model||
     codec.revision!=="18b647098f579ee41db67c0ad4c7f7f39ce0eac1"||
     codec.originalVocabularySha256!=="40ac92aa8a3683693e2bf725d46cf8a4825221185ed29a7fcec550deacf81224"||
     codec.originalBpeSha256!==bpe.sha256||codec.vocabularySize!==9507||
     codec.ticksPerQuarter!==24||codec.tokenizationForCheckpoint!=="atomic"||
     codec.bpeMergesAppliedDuringTraining!==false||!Array.isArray(codec.tokensById)||
     codec.tokensById.length!==9507||Object.keys(vocab).length!==9507||
     codec.tokensById.some((token,id)=>typeof token!=="string"||!Object.hasOwn(vocab,token)||vocab[token]!==id))
    fail("original codec and vocabulary differ");
}
for (const item of manifest.files) if (item.role !== "notice") {
  if (!noticePaths.has(item.noticePath)) fail("license evidence is not inventoried for " + item.path);
  if (!terms(item.license).every(term=>terms(noticePaths.get(item.noticePath)).includes(term)))
    fail("license evidence does not cover declared terms: " + item.path);
}
const inventory = walk(root);
if (inventory.length !== listed.size + 1 ||
    inventory.some(path => path !== "manifest.json" && !listed.has(path)))
  fail("bundle includes unknown/unreviewed files");

// Never allow a locally provided manifest to override an independently
// documented incompatible dependency in the selected pinned runtime.
if (requireComplete || targetIndex !== -1) {
  const policy = JSON.parse(readFileSync(fileURLToPath(new URL("./music_license_policy.json", import.meta.url)), "utf8"));
  if (policy.schemaVersion!==1 || policy.runtime!=="Alibaba/MNN" ||
      policy.runtimeVersion!=="3.6.1" || JSON.stringify(policy.allowedLicenses)!==JSON.stringify(allowedBaseLicenses) ||
      JSON.stringify(policy.allowedExpressions)!==JSON.stringify(allowedLicenses) ||
      !Array.isArray(policy.blockers) || (!privateTest&&(policy.status!=="CLEARED" || policy.blockers.length!==0)))
    fail("distribution blocked pending complete authorized license evidence (see music_license_policy.json)");
  const pin=JSON.parse(readFileSync(fileURLToPath(new URL("./fermata_text_only_confirmed_evidence.json",import.meta.url)),"utf8"));
  const mnn=manifest.files.find(item=>item.path==="libsoundworld_fermata_mnn.so");
  const variant=manifest.candidateVariant;
  if(variant===undefined||variant===null){
    if(mnn?.sha256===pin.arm64LibrarySha256)fail("modified MNN requires its explicit candidate variant");
  }else{
    if(variant!=="isolated-text-only-mnn"||mnn?.sha256!==pin.arm64LibrarySha256)
      fail("unknown or changed text-only MNN variant");
    const notice=manifest.files.find(item=>item.path==="licenses/MNN_TEXT_ONLY_MODIFICATIONS.txt"&&item.role==="notice");
    const clearance=privateTest?{reviewedBuildEvidenceSha256:"9ad04bd5b62e10b905b2d58933be0d9995628414e24bc70533e626ea950bdc80",
      librarySha256:pin.arm64LibrarySha256,modificationNoticeSha256:"e029f062c858246a4b06ea27f736712a598738fbb2fb56e6cfd080389106595a",modificationNoticeSizeBytes:1538}:policy.textOnlyClearance;
    const fingerprint=manifest.reviewedBuildEvidenceSha256;
    if(typeof fingerprint!=="string"||!shaPattern.test(fingerprint)||
       !notice||!clearance||Object.keys(clearance).length!==4||
       clearance.reviewedBuildEvidenceSha256!==fingerprint||
       clearance.librarySha256!==mnn.sha256||
       clearance.modificationNoticeSha256!==notice.sha256||
       clearance.modificationNoticeSizeBytes!==notice.sizeBytes)
      fail("independent exact text-only MNN distribution clearance required");
  }
  requireReviewedVelocityCalibration(manifest);
}

if (targetIndex !== -1) {
  const androidMain = resolve(args[1]);
  const assets = join(androidMain, "assets", "offline-music");
  const libs = join(androidMain, "jniLibs", "arm64-v8a");
  mkdirSync(assets, { recursive: true });
  mkdirSync(libs, { recursive: true });
  for (const item of manifest.files) {
    const dest = binaryRoles.has(item.role) ? join(libs, item.path) : join(assets, item.path);
    mkdirSync(resolve(dest, ".."), { recursive: true });
    copyFileSync(join(root, item.path), dest);
  }
  copyFileSync(manifestFile, join(assets, "manifest.json"));
  console.log("STAGED: verified offline music bundle", manifest.files.length, "artifacts");
} else {
  console.log("VERIFIED: pinned offline music bundle", manifest.files.length, "files", totalBytes, "bytes");
}
