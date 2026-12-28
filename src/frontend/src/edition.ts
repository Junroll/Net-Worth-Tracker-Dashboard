interface DesktopBuild {
  lab: boolean
  identifier: string
  productName: string
  version: string
  native: string
  colors: [string, string, string]
  run: string | null
  built: string
  commit: string
}

declare const __LUMEN_BUILD__: DesktopBuild | null
export const desktop = __LUMEN_BUILD__
export const isLab = desktop?.lab === true
export const productName = desktop?.productName ?? 'Lumen'
