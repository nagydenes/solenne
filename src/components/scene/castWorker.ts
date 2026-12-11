import { type BandContext, cast, type Wire } from "./cast";

/** Casts ring heads off the main thread (see cast.ts). */
type Job = { id: number; wires: Wire[]; cell: number; blend: number; band?: BandContext | undefined };

self.onmessage = (e: MessageEvent<Job>) => {
  const { id, wires, cell, blend, band } = e.data;
  const out = cast(wires, { cell, blend, band });
  self.postMessage({ id, ...out }, { transfer: [out.pos.buffer, out.nrm.buffer, out.idx.buffer] });
};
