// jsdom ships no types; this covers only what scripts/security_headers.ts uses (avoids adding @types/jsdom).
declare module 'jsdom' {
  export class JSDOM {
    constructor(html?: string);
    readonly window: { readonly document: Document };
  }
}
