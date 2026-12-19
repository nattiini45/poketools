/**
 * The decoded value of a dynamic route segment (`[name]`, `[type]`, …).
 *
 * Next.js hands the same segment over in two forms (observed on 16.4.6, in
 * `next dev` and `next start`): a page component's `params` keep the URL's
 * percent-encoding ("Mr.%20Mime", "Zygarde-10%25"), while `generateMetadata`
 * and route handlers get the value decoded ("Mr. Mime", "Zygarde-10%").
 * Calling `decodeURIComponent` on the decoded form threw `URIError: URI
 * malformed` for a name with a literal "%", so /pokemon/Zygarde-10%25 failed.
 *
 * This decodes once when the value is valid percent-encoding and returns it
 * unchanged when it is not, which is right for both forms. A decoded value
 * that contains a valid escape such as "%41" would be decoded a second time;
 * no species, move, item, ability or type name does, and
 * `__tests__/route-param.test.ts` checks every name in the dex.
 */
export function decodeRouteParam(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch (err) {
    if (err instanceof URIError) return value;
    throw err;
  }
}
