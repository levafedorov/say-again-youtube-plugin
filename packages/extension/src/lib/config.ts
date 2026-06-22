// Single accessor for build-time public configuration (DD §5.5). Never import
// import.meta.env.* scattered across files — go through here.
export const BACKEND_URL: string =
  import.meta.env.WXT_BACKEND_URL ?? 'http://localhost:3000'
