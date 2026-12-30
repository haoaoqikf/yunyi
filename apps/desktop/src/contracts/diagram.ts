export type DiagramAttribute = { name: string; data_type?: string; key?: "primary" | "foreign" | "unique" };
export type DiagramItem = {
  id: string; label: string; detail?: string; displayAnnotation?: string; shape?: "process" | "decision" | "terminal" | "initial" | "final"; group?: string;
  rank?: number; lane?: number;
  start?: string; end?: string; progress?: number; attributes?: DiagramAttribute[];
};
type Cardinality = "1" | "0..1" | "0..*" | "1..*";
export type DiagramEdge = { from: string; to: string; label?: string; from_cardinality?: Cardinality; to_cardinality?: Cardinality };
type DiagramGroup = { id: string; label: string };

export type DiagramNode = {
  type: "diagram";
  title?: string;
  kind: "flow" | "architecture" | "state" | "sequence" | "gantt" | "er";
  direction?: "down" | "right";
  nodes: DiagramItem[];
  edges: DiagramEdge[];
  groups?: DiagramGroup[];
  flowLanes?: number;
};
