import { readFileSync } from 'node:fs'
import ts from 'typescript'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

export function markup(value) {
  return React.isValidElement(value) || (Array.isArray(value) && value.some(React.isValidElement))
    ? renderToStaticMarkup(value)
    : value
}
export const renderer = {
  installPlanner() {},
  rateSources: accounts => accounts,
  useActionUpdates() {},
  React,
  markup,
  Icon: ({ name }) => React.createElement('i', { 'data-lucide': name }),
  sequence(items) {
    const rows = items
      .filter((r) => r != null && r !== false && r !== '')
      .map((r, i) => (React.isValidElement(r) && r.key === null ? React.cloneElement(r, { key: i }) : r))
    return rows.length ? rows : null
  },
  region: (node) => node,
  replaceContent(target, node) {
    target.outerHTML = renderToStaticMarkup(node)
  },
  mountContent(target, node) {
    target.innerHTML = renderToStaticMarkup(node)
  },
}

const cache = new Map()
export function compile(path) {
  if (!cache.has(path)) {
    const file = new URL('../src/' + path, import.meta.url)
    const text = readFileSync(file, 'utf8')
    cache.set(
      path,
      ts
        .transpileModule(text, {
          fileName: path,
          compilerOptions: {
            target: ts.ScriptTarget.ES2022,
            module: ts.ModuleKind.ESNext,
            jsx: ts.JsxEmit.React,
          },
        })
        .outputText.replace(/^(import |export \{).*$/gm, '')
        .replace(/^export /gm, ''),
    )
  }
  return cache.get(path)
}

export function sourceFor(name) {
  if (name === 'plannerStore') return compile('ui/plannerStore.ts')
  return name === 'model'
    ? compile('core/fx.ts') + '\n' + compile('core/preferences.ts') + '\n' + compile('core/ledger.ts') + '\n' + compile('core/model.ts') + '\n' + compile('core/planningFx.ts')
    : compile('ui/' + name + '.tsx')
}
