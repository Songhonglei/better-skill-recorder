$installer = Join-Path $PSScriptRoot '../install.ps1'
try { & $installer } catch {
  if ($_.Exception.Message -match 'Windows is unsupported') { return }
  throw
}
throw 'The retired Windows installer must stop before installation.'
