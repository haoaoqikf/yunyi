declare module "virtual:yunyi-protocol" {
  const validate: (value: unknown) => boolean;
  export const composerLimits: Readonly<{inputBytes: number; imageBytes: number}>;
  export default validate;
}
