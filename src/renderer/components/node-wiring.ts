/** One canvas wire as the node settings need it, without React Flow types. */
export type Wire = { source: string; target: string; targetPort?: string; loop?: boolean };

const labels = (wires: Wire[]) => [...new Set(wires.map((wire) => wire.targetPort).filter((port): port is string => !!port))];

/** Loop wires into this node, by the label they carry: the names a mode directive can use. */
export const loopModesInto = (wires: Wire[], nodeId: string) => labels(wires.filter((wire) => wire.target === nodeId && wire.loop));

/** Output ports this node's wires actually carry: a port nothing reads is only a warning. */
export const wiredPortsFrom = (wires: Wire[], nodeId: string) => labels(wires.filter((wire) => wire.source === nodeId));
