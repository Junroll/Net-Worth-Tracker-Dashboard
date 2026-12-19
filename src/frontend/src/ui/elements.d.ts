import 'react'
declare module 'react' {
  interface CSSProperties {
    [variable: `--${string}`]: string | number | undefined
  }
  namespace JSX {
    interface IntrinsicElements {
      'lumen-value': HTMLAttributes<HTMLElement>
      'roll-face': HTMLAttributes<HTMLElement>
      'roll-digit': HTMLAttributes<HTMLElement>
    }
  }
}
