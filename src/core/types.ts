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
  /**
   * Cómo se escribe:
   *  - own (por defecto): el archivo es entero del arnés.
   *  - merge: JSON/TOML compartido con el usuario; se fusiona solo lo nuestro y se puede quitar después.
   *  - block: Markdown compartido; lo nuestro va dentro de un bloque delimitado.
   */
  mode?: WriteMode;
}

export type WriteMode = "own" | "merge" | "block";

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
