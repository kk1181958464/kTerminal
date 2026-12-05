import type { Api } from '../shared/types'

declare global {
  interface Window {
    electron: {
      process: {
        platform: NodeJS.Platform
        versions: NodeJS.ProcessVersions
      }
    }
    api: Api
  }
}
