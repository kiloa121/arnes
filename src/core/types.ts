import type { ResolvedHarness, TargetId } from "./schema.ts";

export type Feature = "rules" | "skills" | "agents" | "commands" | "mcp" | "hooks" | "permissions";

/** Cómo de fiel fue la traducción de un elemento a un agente concreto. */
export type Fidelity = "full" | "lossy" | "skipped";

export interface FidelityNote {
  target: TargetId;
  feature: Feature;
  item: string;
  fidelity: Fidelity;
  reason?: string;
}

export interface GeneratedFile {
  /** Ruta relativa a la raíz del repo, formato posix. */
  path: string;
  /** Texto (utf-8) o binario (recursos de skills). */
  content: string | Uint8Array;
}

export interface AdapterOutput {
  files: GeneratedFile[];
  notes: FidelityNote[];
}

export interface Adapter {
  id: TargetId;
  name: string;
  /** Binarios con los que detectar si el agente está instalado (doctor). */
  binaries: string[];
  generate(h: ResolvedHarness): AdapterOutput;
}
