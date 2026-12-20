// Types for eslint-plugin-i18n.mjs, for its tests (src/i18n/lint.test.ts).
import type { RuleTester } from 'oxlint/plugins-dev'

type Rule = Parameters<RuleTester['run']>[1]

export const ATTRIBUTES: Set<string>
export function readAllowlist(file?: string): Set<string>
export function checked(filename: string, allowed?: Set<string>): boolean
export const noLiteralStrings: Rule
declare const plugin: { meta: { name: string }; rules: { 'no-literal-strings': Rule } }
export default plugin
