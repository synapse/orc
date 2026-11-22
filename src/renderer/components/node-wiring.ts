/** One canvas wire as the node settings need it, without React Flow types. */
export type Wire = { source: string; target: string; targetPort?: string; loop?: unknown };

const labels = (wires: Pick<Wire, 'targetPort'>[]) => [...new Set(wires.map((wire) => wire.targetPort).filter((port): port is string => !!port))];

/** Loop wires into this node, by the label they carry: the names a mode directive can use. */
export const loopModesInto = (wires: Wire[], nodeId: string) => labels(wires.filter((wire) => wire.target === nodeId && wire.loop));

/** Output ports this node's wires actually carry: a port nothing reads is only a warning. */
export const wiredPortsFrom = (wires: Wire[], nodeId: string) => labels(wires.filter((wire) => wire.source === nodeId));

/** Ports wired into a node, each with the node ids whose labelled wires carry it. */
export const portsInto = (wires: Pick<Wire, 'source' | 'target' | 'targetPort' | 'loop'>[], nodeId: string) => {
  // Loop labels select mode directives; only forward wires deliver {{in.<port>}} values.
  const incoming = wires.filter((wire) => wire.target === nodeId && wire.targetPort && !wire.loop);
  return labels(incoming).map((port) => ({
    port,
    sources: [...new Set(incoming.filter((wire) => wire.targetPort === port).map((wire) => wire.source))],
  }));
};
