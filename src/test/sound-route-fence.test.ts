import {describe,it,expect} from "vitest";
import { SoundRouteFence } from "../lib/sw/sound-route-fence";

describe("real microphone-route generations in YAMNet observations",()=>{
  it("isolates two different microphones of the same source category",()=>{
    const gate=new SoundRouteFence();
    expect(gate.observe({source:"headsetMic",routeGeneration:2})).toBe("first");
    expect(gate.observe({source:"headsetMic",routeGeneration:2})).toBe("same");
    expect(gate.observe({source:"headsetMic",routeGeneration:3})).toBe("changed");
    expect(gate.observe({source:"headsetMic",routeGeneration:2})).toBe("stale");
    expect(gate.observe({source:"headsetMic",routeGeneration:3})).toBe("same");
  });
  it("handles phone-to-Bluetooth transitions and ignores late callbacks",()=>{
    const gate=new SoundRouteFence();
    expect(gate.observe({source:"phoneMic",routeGeneration:10})).toBe("first");
    expect(gate.observe({source:"bluetoothMic",routeGeneration:11})).toBe("changed");
    expect(gate.observe({source:"phoneMic",routeGeneration:10})).toBe("stale");
    gate.reset();
    expect(gate.observe({source:"phoneMic",routeGeneration:14})).toBe("first");
  });
  it("never downgrades a versioned physical route to unversioned callbacks",()=>{
    const gate=new SoundRouteFence();
    expect(gate.observe({source:"phoneMic",routeGeneration:20})).toBe("first");
    expect(gate.observe({source:"headsetMic"})).toBe("stale");
    expect(gate.observe({source:"phoneMic"})).toBe("stale");
    expect(gate.observe({source:"phoneMic",routeGeneration:21})).toBe("changed");
    expect(gate.observe({source:"phoneMic",routeGeneration:20})).toBe("stale");
    gate.reset();
    expect(gate.observe({source:"headsetMic"})).toBe("first");
  });
  it("resets unversioned evidence when the first physical generation arrives",()=>{
    const gate=new SoundRouteFence();
    expect(gate.observe({source:"phoneMic"})).toBe("first");
    expect(gate.observe({source:"phoneMic",routeGeneration:3})).toBe("changed");
    expect(gate.observe({source:"headsetMic",routeGeneration:3})).toBe("stale");
    expect(gate.observe({source:"unknown",routeGeneration:4})).toBe("stale");
    expect(gate.observe({source:"phoneMic",routeGeneration:3})).toBe("same");
    expect(gate.observe({source:"headsetMic",routeGeneration:4})).toBe("changed");
  });
  it("revokes previous microphone evidence even before the new route emits a label",()=>{
    const gate=new SoundRouteFence();
    expect(gate.observe({source:"phoneMic",routeGeneration:20})).toBe("first");
    expect(gate.advanceGeneration(21)).toBe(true);
    expect(gate.observe({source:"phoneMic",routeGeneration:20})).toBe("stale");
    expect(gate.observe({source:"phoneMic"})).toBe("stale");
    expect(gate.advanceGeneration(20)).toBe(false);
    expect(gate.observe({source:"headsetMic",routeGeneration:21})).toBe("first");
    expect(gate.advanceGeneration(21)).toBe(false);
    expect(gate.observe({source:"headsetMic",routeGeneration:21})).toBe("same");
  });
  it("rejects impossible generations and supports earlier Android metadata",()=>{
    const gate=new SoundRouteFence();
    expect(gate.observe({source:"phoneMic",routeGeneration:NaN})).toBe("stale");
    expect(gate.observe({source:"phoneMic",routeGeneration:-1})).toBe("stale");
    expect(gate.observe({source:"phoneMic"})).toBe("first");
    expect(gate.observe({source:"headsetMic"})).toBe("changed");
    expect(gate.observe({source:"headsetMic"})).toBe("same");
  });
});
