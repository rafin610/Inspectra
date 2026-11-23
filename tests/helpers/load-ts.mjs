import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const ROOT = new URL('../../', import.meta.url);

/** Compiles a TypeScript source file from the project root to an ESM data URL. */
export async function tsModuleUrl(relativePath, importMap = {}) {
  const source = await readFile(new URL(relativePath, ROOT), 'utf8');
  let compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      verbatimModuleSyntax: false,
    },
  }).outputText;
  for (const [specifier, replacement] of Object.entries(importMap)) {
    compiled = compiled
      .split(`'${specifier}'`).join(`'${replacement}'`)
      .split(`"${specifier}"`).join(`"${replacement}"`);
  }
  return `data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`;
}

/** Loads a TypeScript source file from the project root as an ESM module. */
export async function loadTsModule(relativePath, importMap = {}) {
  return import(await tsModuleUrl(relativePath, importMap));
}
