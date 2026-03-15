# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added
- Created a top-level `src/` directory to cleanly separate application source code from root configuration.
- Integrated `gsap` library into the frontend for advanced timeline and transform animations.
- Implemented `MagicBento.jsx` component to replace static Bento Grid layouts with a highly interactive, animated dashboard. 

### Changed
- Relocated `/frontend` and `/backend` directories into the root `/src` directory.
- Refactored `App.jsx` to mount `<MagicBento />` instead of `<BentoGrid />`, mapping existing chart/graph components natively into the new animated wrapper.
- Fixed Python virtual environment absolute paths broken by the directory relocation.

### Removed
- Extraneous Node/Vite boilerplates (`bento-grid.jsx`, `App.css`, redundant SVG logos).
- Deleted redundant root-level `node_modules` and `.npm-cache` from the frontend to resolve Vite loader EPERM crashes.
- Removed JSDoc inline comments from `App.jsx` and `MagicBento.jsx` per updated workflow constraints separating user and developer documentation.
