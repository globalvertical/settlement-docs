param([Parameter(Mandatory=$true)][string]$InputJson)
# WPS COM batch converter: docx -> pdf (KWPS), xlsx -> pdf (KET).
# Input JSON: { jobs: [ { input, output, type: "word"|"excel" } ] }
$ErrorActionPreference = 'Continue'
$json = [System.IO.File]::ReadAllText($InputJson, [System.Text.Encoding]::UTF8)
$payload = $json | ConvertFrom-Json
$wordJobs = @($payload.jobs | Where-Object { $_.type -eq 'word' })
$excelJobs = @($payload.jobs | Where-Object { $_.type -eq 'excel' })
$results = @()

if ($wordJobs.Count -gt 0) {
  try {
    $word = New-Object -ComObject KWPS.Application
    $word.Visible = $false
    $word.DisplayAlerts = 0
    foreach ($j in $wordJobs) {
      try {
        $doc = $word.Documents.Open($j.input, $false, $true)
        $doc.ExportAsFixedFormat($j.output, 17)
        $doc.Close(0)
        $results += @{ input = $j.input; output = $j.output; ok = $true }
      } catch {
        $results += @{ input = $j.input; output = $j.output; ok = $false; error = $_.Exception.Message }
      }
    }
    $word.Quit()
  } catch {
    foreach ($j in $wordJobs) { $results += @{ input = $j.input; output = $j.output; ok = $false; error = $_.Exception.Message } }
  }
}

if ($excelJobs.Count -gt 0) {
  try {
    $excel = New-Object -ComObject KET.Application
    $excel.Visible = $false
    $excel.DisplayAlerts = $false
    foreach ($j in $excelJobs) {
      try {
        $wb = $excel.Workbooks.Open($j.input, $false, $true)
        $wb.ExportAsFixedFormat(0, $j.output)
        $wb.Close($false)
        $results += @{ input = $j.input; output = $j.output; ok = $true }
      } catch {
        $results += @{ input = $j.input; output = $j.output; ok = $false; error = $_.Exception.Message }
      }
    }
    $excel.Quit()
  } catch {
    foreach ($j in $excelJobs) { $results += @{ input = $j.input; output = $j.output; ok = $false; error = $_.Exception.Message } }
  }
}

[System.IO.File]::WriteAllText(($InputJson + '.result.json'), ($results | ConvertTo-Json -Depth 4), [System.Text.Encoding]::UTF8)
