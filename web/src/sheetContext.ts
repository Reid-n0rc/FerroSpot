// Whether a component is drawn inside a sheet (Sheet.tsx provides it): one
// sheet at a time (docs/ux.md → Navigation), so what would open a sheet opens
// in place there instead (the browse view, #424).
import { createContext, useContext } from 'react'

export const InSheet = createContext(false)

export const useInSheet = (): boolean => useContext(InSheet)
