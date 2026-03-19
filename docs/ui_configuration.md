# UI Configuration Guide: MagicBento Dashboard

The application features a deeply interactive `MagicBento` component for its primary dashboard view. This component includes particle effects, mouse-tracking spotlights, and global hover interactions.

## Configuring the Dashboard

You can customize the visual effects by adjusting the properties on the `<MagicBento />` component located in `src/frontend/src/App.jsx`.

### Available Properties

| Property | Type | Default | Description |
|---|---|---|---|
| `enableStars` | boolean | `true` | Toggles the star/particle emission effect within cards. |
| `particleCount` | number | `12` | The number of particles spawned inside star-enabled cards per instance. |
| `enableSpotlight` | boolean | `true` | Toggles the global spotlight effect tracking mouse proximity. |
| `spotlightRadius` | number | `300` | The pixel radius for the global mouse spotlight effect. |
| `enableBorderGlow` | boolean | `true` | Toggles glowing pseudo-borders on hover. |
| `glowColor` | string | `'132, 0, 255'`| The RGB string used for pseudo-effects in CSS (color of glows/particles). |
| `enableTilt` | boolean | `false` | Toggles 3D transform skew/tilt effect on mouse hover. |
| `enableMagnetism` | boolean | `false` | Enables slight position pulling toward the mouse cursor on hover. |
| `clickEffect` | boolean | `true` | Toggles click ripple effect animations on the cards. |
| `disableAnimations`| boolean | `false` | Disables all visual interactive effects entirely (also automatically falls back to `true` on mobile devices). |

### Example Usage

To disable the star effects but increase the spotlight radius, make the following adjustment in your `App.jsx`:

```jsx
<MagicBento
  items={items}
  enableStars={false}
  spotlightRadius={500}
  glowColor="0, 255, 128" // Changes the theme color to vibrant green
/>
```

## Dashboard Layout Mapping

The primary `/dashboard` route natively maps internal grid structures dynamically into the `<MagicBento />` items array.

### Sub-Components
- **Equities & Cryptocurrencies Grid**: These arrays independently evaluate market histories dynamically toggled via the synchronized `<Lock>` constraint. You can decouple these graphs by clicking the top-right `Unlock` indicator over either cell.
- **Timestamp Widgets**: Pulse beacons auto-calculate refresh metrics. These indicators (Emerald for Equities, Purple for Crypto) reflect that background telemetry loops fetch chronometric arrays automatically traversing independent market closure bounds.
- **At-A-Glance Aggregator**: This unit actively summates `CASH_SAVINGS`, `REAL_ESTATE`, underlying aggregated investment vectors, and dynamic Liabilities into a unified quadrant layout natively tied to the underlying SQLite models.
