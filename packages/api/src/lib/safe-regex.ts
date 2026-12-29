/**
 * Regular expressions written by people (field patterns in forms and workflow validators) run on RE2, which takes time
 * linear in the input. The built-in engine backtracks: one crafted pattern and value would stop the whole server.
 * RE2 has no look-ahead, look-behind or back-references, so patterns that use them are refused.
 */
import { RE2JS } from 're2js';

export interface SafeRegex { test(value: string): boolean }

export function compileUserPattern(pattern: string): SafeRegex | null {
  try {
    const re = RE2JS.compile(pattern);
    return { test: (value) => re.matcher(value).find() };
  } catch {
    return null;
  }
}
