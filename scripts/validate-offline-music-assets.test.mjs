import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { createHash } from "node:crypto";
import { requireReviewedVelocityCalibration } from "./fermata-velocity-review.mjs";
import { spawnSync } from "node:child_process";

const validator = resolve("scripts/validate-offline-music-assets.mjs");
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
function elf(machine=183) {
  const bytes=Buffer.alloc(64);
  Buffer.from([0x7f,0x45,0x4c,0x46,2,1,1,0]).copy(bytes);
  bytes.writeUInt16LE(3,16);
  bytes.writeUInt16LE(machine,18);
  return bytes;
}
function fixture() {
  const folder=mkdtempSync(join(tmpdir(),"sw-model-contract-"));
  const root=join(folder,"offline-music");
  mkdirSync(root,{recursive:true});
  const artifacts=[
    ["weights/model.mnn","model",Buffer.from("fixture model")],
    ["tokens/tokenizer.json","tokenizer",Buffer.from("{}")],
    ["libmnn.so","mnn-arm64",elf()],
    ["libsynth.so","synth-arm64",elf()],
    ["instruments/bank.bin","soundbank",Buffer.from("fixture soundbank")],
    ["licenses/LICENSE","notice",Buffer.from("Apache License\nVersion 2.0, January 2004\n")],
  ];
  const files=artifacts.map(([path,role,bytes])=>{
    const destination=join(root,path);
    mkdirSync(dirname(destination),{recursive:true});
    writeFileSync(destination,bytes);
    return {path,role,license:"Apache-2.0",owner:"Fixture",
      sourceUrl:"https://example.org/fixture-only",
      sha256:hash(bytes),sizeBytes:bytes.length,
      ...(role==="notice"?{}:{noticePath:"licenses/LICENSE"})};
  });
  const manifest={schemaVersion:1,model:"haster/Fermata-0.2B-v1",runtime:"Alibaba/MNN",
    reviewedBy:"Automated contract fixture",reviewedAt:"2026-11-20",files};
  writeFileSync(join(root,"manifest.json"),JSON.stringify(manifest));
  return {folder,root,manifest};
}
const execute=(folder,...args)=>spawnSync(process.execPath,[validator,...args],{cwd:folder,encoding:"utf8"});
const save=f=>writeFileSync(join(f.root,"manifest.json"),JSON.stringify(f.manifest));
test("accepts complete synthetic metadata as a contract fixture only",()=>{
  const f=fixture();
  try{const p=execute(f.folder);assert.equal(p.status,0,p.stderr);}finally{rmSync(f.folder,{recursive:true,force:true});}
});
test("rejects a renamed x86_64 shared library",()=>{
  const f=fixture();
  try{
    const bytes=elf(62);
    writeFileSync(join(f.root,"libmnn.so"),bytes);
    const entry=f.manifest.files.find(x=>x.role==="mnn-arm64");
    entry.sha256=hash(bytes);entry.sizeBytes=bytes.length;save(f);
    const p=execute(f.folder);
    assert.notEqual(p.status,0);
    assert.match(p.stderr,/not an arm64-v8a ELF/);
  }finally{rmSync(f.folder,{recursive:true,force:true});}
});
test("rejects incorrect license notice even with valid hashes",()=>{
  const f=fixture();
  try{
    const bytes=Buffer.from("A non-Apache license");
    writeFileSync(join(f.root,"licenses/LICENSE"),bytes);
    const entry=f.manifest.files.find(x=>x.role==="notice");
    entry.sha256=hash(bytes);entry.sizeBytes=bytes.length;save(f);
    const p=execute(f.folder);
    assert.notEqual(p.status,0);
    assert.match(p.stderr,/does not identify Apache-2.0/);
  }finally{rmSync(f.folder,{recursive:true,force:true});}
});
test("MIT and Apache together need both actual notice texts",()=>{
  const f=fixture();
  try{
    const entry=f.manifest.files.find(x=>x.role==="notice");
    const artifact=f.manifest.files.find(x=>x.role==="mnn-arm64");
    artifact.license="Apache-2.0 AND MIT";save(f);
    assert.match(execute(f.folder).stderr,/does not cover declared terms/);
    entry.license="Apache-2.0 AND MIT";save(f);
    assert.match(execute(f.folder).stderr,/does not contain MIT terms/);
    const bytes=Buffer.from('Apache License\nVersion 2.0\nCopyright fixture\nPermission is hereby granted, free of charge\nTHE SOFTWARE IS PROVIDED "AS IS"');
    writeFileSync(join(f.root,"licenses/LICENSE"),bytes);
    entry.sha256=hash(bytes);entry.sizeBytes=bytes.length;save(f);
    const p=execute(f.folder);assert.equal(p.status,0,p.stderr);
    artifact.license="GPL-3.0";save(f);
    assert.notEqual(execute(f.folder).status,0);
  }finally{rmSync(f.folder,{recursive:true,force:true});}
});
test("LLVM exception is allowed but not covered by ordinary Apache or a label alone",()=>{
  const f=fixture();
  try{
    const notice=f.manifest.files.find(x=>x.role==="notice");
    const artifact=f.manifest.files.find(x=>x.role==="mnn-arm64");
    artifact.license="Apache-2.0 WITH LLVM-exception";save(f);
    assert.match(execute(f.folder).stderr,/does not cover declared terms/);
    notice.license="Apache-2.0 AND Apache-2.0 WITH LLVM-exception";save(f);
    assert.match(execute(f.folder).stderr,/does not contain LLVM exception terms/);
    const bytes=Buffer.from("Apache License Version 2.0\nLLVM Exceptions to the Apache 2.0 License\nTest markers only: embedded into an Object form; with respect to the Combined Software");
    writeFileSync(join(f.root,notice.path),bytes);
    notice.sha256=hash(bytes);notice.sizeBytes=bytes.length;save(f);
    const result=execute(f.folder);assert.equal(result.status,0,result.stderr);
    artifact.license="Apache-2.0 WITH Classpath-exception-2.0";save(f);
    assert.notEqual(execute(f.folder).status,0);
  }finally{rmSync(f.folder,{recursive:true,force:true});}
});
test("BSD-3-Clause requires original terms and does not allow other BSD variants",()=>{
  const f=fixture();
  try{
    const notice=f.manifest.files.find(x=>x.role==="notice");
    const artifact=f.manifest.files.find(x=>x.role==="mnn-arm64");
    artifact.license="Apache-2.0 AND BSD-3-Clause";save(f);
    assert.match(execute(f.folder).stderr,/does not cover declared terms/);
    notice.license=artifact.license;save(f);
    assert.match(execute(f.folder).stderr,/does not contain BSD-3-Clause terms/);
    const original=readFileSync(resolve("docs/fermata-license-review/skia-m69-original-LICENSE"));
    const bytes=Buffer.concat([Buffer.from("Apache License Version 2.0\n"),original]);
    writeFileSync(join(f.root,notice.path),bytes);
    notice.sha256=hash(bytes);notice.sizeBytes=bytes.length;save(f);
    const result=execute(f.folder);assert.equal(result.status,0,result.stderr);
    for(const invalid of ["BSD-2-Clause","BSD-4-Clause","Apache-2.0 OR BSD-3-Clause"]){
      artifact.license=invalid;save(f);assert.notEqual(execute(f.folder).status,0);
    }
  }finally{rmSync(f.folder,{recursive:true,force:true});}
});
test("rejects external symlinks in place of the bundle root",()=>{
  const f=fixture(),dir=mkdtempSync(join(tmpdir(),"sw-link-contract-"));
  try{
    symlinkSync(f.root,join(dir,"offline-music"),"dir");
    const p=execute(dir);
    assert.notEqual(p.status,0);
    assert.match(p.stderr,/root symlink forbidden/);
  }finally{rmSync(dir,{recursive:true,force:true});rmSync(f.folder,{recursive:true,force:true});}
});

test("a generic fixture cannot be staged as a complete reviewed original codec",()=>{
  const f=fixture();
  try{
    const p=execute(f.folder,"--require-complete");
    assert.notEqual(p.status,0);
    assert.match(p.stderr,/missing runtime-required artifact/);
  }finally{rmSync(f.folder,{recursive:true,force:true});}
});

test("optional staging never copies an incomplete bundle into an APK",()=>{
  const f=fixture();
  try{
    const target=join(f.folder,"android-main");
    const p=execute(f.folder,"--stage",target);
    assert.notEqual(p.status,0);
    assert.match(p.stderr,/missing runtime-required artifact/);
    assert.equal(existsSync(target),false);
  }finally{rmSync(f.folder,{recursive:true,force:true});}
});
test("complete-shaped metadata cannot stage an extra native runtime",()=>{
  const f=fixture();
  try{
    const paths=[
      ["model/config.json","model"],["model/llm_config.json","model"],
      ["model/llm.mnn","model"],["model/llm.mnn.weight","model"],["model/tokenizer.txt","model"],
      ["tokenizer/vocab.json","tokenizer"],["tokenizer/bpe.json","tokenizer"],["tokenizer/codec.json","tokenizer"],
      ["libsoundworld_fermata_mnn.so","mnn-arm64"],["libsoundworld_sonivox.so","synth-arm64"],
      ["instruments/sonivox-embedded-bank.json","soundbank"],["libextra.so","mnn-arm64"],
      ["licenses/LICENSE","notice"],
    ];
    rmSync(f.root,{recursive:true,force:true});mkdirSync(f.root);
    f.manifest.files=paths.map(([path,role])=>{
      const bytes=role.endsWith("-arm64")?elf():role==="notice"?Buffer.from("Apache License\nVersion 2.0"):Buffer.from("{}");
      const dest=join(f.root,path);mkdirSync(dirname(dest),{recursive:true});writeFileSync(dest,bytes);
      return {path,role,license:"Apache-2.0",owner:"Fixture",sourceUrl:"https://example.org/fixture-only",
        sha256:hash(bytes),sizeBytes:bytes.length,...(role==="notice"?{}:{noticePath:"licenses/LICENSE"})};
    });
    save(f);
    const target=join(f.folder,"android-main");
    const p=execute(f.folder,"--stage",target);
    assert.notEqual(p.status,0);assert.match(p.stderr,/unexpected reviewed runtime artifact/);
    assert.equal(existsSync(target),false);
  }finally{rmSync(f.folder,{recursive:true,force:true});}
});
test("a missing optional bundle still permits a diagnostic APK",()=>{
  const folder=mkdtempSync(join(tmpdir(),"sw-no-music-"));
  try{
    const target=join(folder,"android-main");
    const p=execute(folder,"--stage",target);
    assert.equal(p.status,0,p.stderr);
    assert.match(p.stdout,/SHELL_ONLY/);
    assert.equal(existsSync(target),false);
  }finally{rmSync(folder,{recursive:true,force:true});}
});

test("reviewed original velocity evidence is exact, immutable and never auto-approved",()=>{
  const report={model:"haster/Fermata-0.2B-v1",revision:"18b647098f579ee41db67c0ad4c7f7f39ce0eac1",
    originalVocabularySha256:"40ac92aa8a3683693e2bf725d46cf8a4825221185ed29a7fcec550deacf81224",
    scope:"paired-midi-arithmetic-candidate",values:Array.from({length:16},(_,i)=>i+1),
    provenanceVerified:false,productionApproved:false,
    receipts:[{sourceUrl:"https://example.invalid/test-only",receiptSha256:"a".repeat(64),
      midiSha256:"b".repeat(64),noteCount:16}]};
  const bind=()=>{
    const reportJson=JSON.stringify(report);
    return {velocityCalibration:{schemaVersion:1,reviewedBy:"test-only",reviewedAt:"2026-12-03",
      reportJson,reviewedReportSha256:hash(Buffer.from(reportJson))}};
  };
  assert.throws(()=>requireReviewedVelocityCalibration({}),/independent review required/);
  const manifest=bind();
  const values=requireReviewedVelocityCalibration(manifest);
  assert.deepEqual(values,report.values);assert.equal(Object.isFrozen(values),true);
  manifest.velocityCalibration.reportJson+=" ";
  assert.throws(()=>requireReviewedVelocityCalibration(manifest),/report digest/);
  report.values[1]=1;
  assert.throws(()=>requireReviewedVelocityCalibration(bind()),/invalid velocity values/);
  report.values[1]=2;
  report.originalVocabularySha256="a".repeat(64);
  assert.throws(()=>requireReviewedVelocityCalibration(bind()),/original evidence/);
  report.originalVocabularySha256="40ac92aa8a3683693e2bf725d46cf8a4825221185ed29a7fcec550deacf81224";
  report.receipts.push(report.receipts[0]);
  assert.throws(()=>requireReviewedVelocityCalibration(bind()),/invalid paired evidence receipt/);
});

// The project profile is a separate, exact-byte reviewed candidate, not an original pair report.
test("compatible velocity profile requires exact review and never claims original evidence", async()=>{
  const {readFileSync}=await import("node:fs");
  const {createHash}=await import("node:crypto");
  const {requireReviewedVelocityCalibration,reviewedDecoderStatus}=await import("./fermata-velocity-review.mjs");
  const report=JSON.parse(readFileSync(new URL("./fermata_project_velocity_v1.json",import.meta.url),"utf8"));
  const bind=()=>{const reportJson=JSON.stringify(report);return {velocityCalibration:{schemaVersion:1,
    reviewedBy:"test-only",reviewedAt:"2026-12-11",reportJson,reviewedReportSha256:createHash("sha256").update(reportJson).digest("hex")}}};
  assert.deepEqual(requireReviewedVelocityCalibration(bind()),[4,12,20,28,36,44,52,60,68,76,84,92,100,108,116,124]);
  assert.equal(reviewedDecoderStatus(bind()),"verified-compatible-v1");
  report.originalCalibration=true;
  assert.throws(()=>requireReviewedVelocityCalibration(bind()),/compatible velocity profile/);
  report.originalCalibration=false;report.values[0]=1;
  assert.throws(()=>requireReviewedVelocityCalibration(bind()),/compatible velocity profile/);
});
