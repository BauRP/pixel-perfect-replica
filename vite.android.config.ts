import { defineConfig, type Plugin } from "vite";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import tsconfigPaths from "vite-tsconfig-paths";

// Explicit future reviewed build only. Ordinary builds never load the model
// manifest or register the production engine. The existing package validator
// remains authoritative; a CLI flag cannot override its independent review.
function reviewedMusicBuild(){
  if(process.env.SOUNDWORLD_REVIEWED_MUSIC_BUILD!=="1")return null;
  execFileSync("node",["scripts/validate-offline-music-assets.mjs","--require-complete"],{stdio:"inherit"});
  const raw=readFileSync("offline-music/manifest.json");
  const codec=readFileSync("offline-music/tokenizer/codec.json");
  const manifest=JSON.parse(raw.toString("utf8"));
  const descriptor=JSON.parse(codec.toString("utf8"));
  const decoderStatus=descriptor.decoderStatus;
  if((descriptor.decoderStatus!=="verified-original"&&decoderStatus!=="verified-compatible-v1")||!manifest.decoderReview)
    throw Error("Independently reviewed original Fermata decoder required for the Android music entry");
  const values:unknown=JSON.parse(manifest.velocityCalibration.reportJson).values;
  if(!Array.isArray(values)||values.length!==16||values.some((v,i)=>!Number.isInteger(v)||v<1||v>127||(i>0&&v<=values[i-1])))
    throw Error("Invalid approved Fermata velocity calibration");
  const hash=(data:Buffer|string)=>createHash("sha256").update(data).digest("hex");
  return {values:values as number[],decoderStatus,manifestSha256:hash(raw),codecSha256:hash(codec)};
}
const reviewed=reviewedMusicBuild();
function reviewedWebReceipt():Plugin{
  return {
    name:"soundworld-reviewed-web-receipt",
    enforce:"post",
    generateBundle:{
      order:"post",
      handler(_options,bundle){
        if(!reviewed)return;
        const entries=Object.values(bundle).filter(chunk=>chunk.type==="chunk"&&chunk.isEntry);
        const entry=entries[0];
        if(entries.length!==1||!entry||entry.type!=="chunk"||!/^assets\/[A-Za-z0-9_.-]+\.js$/.test(entry.fileName))
          throw Error("Expected one compiled Android music entry");
        // A build/byte binding, NOT evidence of actual inference or audio.
        this.emitFile({type:"asset",fileName:"reviewed-music-web.json",source:JSON.stringify({
          schemaVersion:1,manifestSha256:reviewed.manifestSha256,codecSha256:reviewed.codecSha256,
          calibration:reviewed.values,decoderStatus:reviewed.decoderStatus,entry:entry.fileName,
          entrySha256:createHash("sha256").update(entry.code).digest("hex"),
        })});
      },
    },
  };
}

/** Standalone offline SPA for Android; the website retains its existing TanStack Start build. */
export default defineConfig({
  plugins: [react(), tailwindcss(), tsconfigPaths(), ...(reviewed?[reviewedWebReceipt()]:[])],
  base: "/",
  define: { "import.meta.env.VITE_ANDROID_BUILD": JSON.stringify(true),
    __SW_REVIEWED_MUSIC_CALIBRATION__:JSON.stringify(reviewed?.values??null),
    __SW_REVIEWED_MUSIC_DECODER_STATUS__:JSON.stringify(reviewed?.decoderStatus??null) },
  // Android 12's bundled WebView may be older than Tailwind CSS v4's
  // Chrome 111 minimum. Lower the compiled CSS for Chrome 91 without
  // changing the website theme, source styles, or design token values.
  css: {
    transformer: "lightningcss",
    lightningcss: { targets: { chrome: 91 << 16 } },
  },
  build: {
    // Android WebView can lag behind desktop Chrome, particularly inside
    // emulator system images. Vite 8's default modern output caused a real
    // "Uncaught SyntaxError: Unexpected token '{'" in the bundled app.
    // Keep the Android SPA's JavaScript syntax at ES2018, independent of
    // the separate website production build.
    target: "es2018",
    cssTarget: "chrome91",
    cssMinify: "lightningcss",
    outDir: "dist-android",
    emptyOutDir: true,
    rollupOptions: { input: "native/index.html" },
  },
});
