export type ProductionKbPackageMetadata = {
  readonly packageName: string;
  readonly packageVersion: string;
  readonly packageSchemaVersion: number;
  readonly sourceCheckpointTag: string;
  readonly sourceCommitSha: string;
  readonly manifestSha256: string;
  readonly counts: { readonly products: number; readonly aliases: number; readonly categories: number };
};

export const PRODUCTION_KB_PACKAGE_V1 = {
  packageName: 'kaida-kb-v1',
  packageVersion: 'v1',
  packageSchemaVersion: 1,
  sourceCheckpointTag: 'v0.1.0-kb-foundation',
  sourceCommitSha: '25a27637d3c131c6ab22f855e7d0d872745ea6e9',
  manifestSha256: '61a80b0aac2cadd335370c2a1e5e72103aff5214e2d976a5954fa371ba70fa21',
  counts: { products: 682, aliases: 210, categories: 35 },
} as const satisfies ProductionKbPackageMetadata;

// production-kb-v2: PO-approved 2026-12-13. Its manifest names the v1 source as base_source_checkpoint_tag / base_source_commit_sha.
export const PRODUCTION_KB_PACKAGE_V2 = {
  packageName: 'kaida-kb-v2',
  packageVersion: 'v2',
  packageSchemaVersion: 1,
  sourceCheckpointTag: 'v0.1.0-kb-foundation',
  sourceCommitSha: '25a27637d3c131c6ab22f855e7d0d872745ea6e9',
  manifestSha256: '6778b6420b978a08f227f9212fff1637b65608f90d10d0e8035c1aab6c96c97e',
  counts: { products: 985, aliases: 985, categories: 44 },
} as const satisfies ProductionKbPackageMetadata;

// Every pinned package, oldest first. The order is the install order: a package older than the installed one is refused.
export const PRODUCTION_KB_PACKAGES: readonly ProductionKbPackageMetadata[] = [PRODUCTION_KB_PACKAGE_V1, PRODUCTION_KB_PACKAGE_V2];

export const PRODUCTION_KB_PACKAGE_CURRENT = PRODUCTION_KB_PACKAGE_V2;
