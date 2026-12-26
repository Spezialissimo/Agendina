import { SettingRow } from './SettingRow.tsx'

export function PagesSettings() {
  return (
    <div className="setting-rows">
      <SettingRow title="Download all pages" hint="Markdown files in a zip.">
        <a className="button" href="/api/export" download aria-label="Download all pages">
          Download
        </a>
      </SettingRow>
    </div>
  )
}
