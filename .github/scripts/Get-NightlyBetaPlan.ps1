#!/usr/bin/env pwsh
#Requires -Version 7.6
[CmdletBinding()]
param(
    [string] $RepoRoot = (Get-Location).Path,
    [datetime] $NowUtc = ([datetime]::UtcNow),
    [string] $OutputPath = $env:GITHUB_OUTPUT
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

function Invoke-Git {
    [CmdletBinding()]
    [OutputType([object[]])]
    param([Parameter(Mandatory = $true)][string[]] $Arguments, [switch] $AllowFailure)

    $previousPreference = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $output = & { $ErrorActionPreference = 'Continue'; git @Arguments 2>$null }
        $exitCode = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $previousPreference
    }

    if ($exitCode -ne 0) {
        if ($AllowFailure) {
            return $null
        }
        throw "git $($Arguments -join ' ') failed with exit code $exitCode"
    }
    return @($output)
}

function Get-FirstOutput {
    [CmdletBinding()]
    [OutputType([string])]
    param([object] $Value)

    $items = @($Value)
    if ($items.Count -eq 0) {
        return $null
    }
    return [string]$items[0]
}

function Get-CentralTimeZone {
    [CmdletBinding()]
    [OutputType([System.TimeZoneInfo])]
    param()
    foreach ($id in @('Central Standard Time', 'America/Chicago')) {
        try {
            return [System.TimeZoneInfo]::FindSystemTimeZoneById($id)
        } catch [System.TimeZoneNotFoundException] {
            continue
        } catch [System.InvalidTimeZoneException] {
            continue
        }
    }
    throw 'Could not resolve the America/Chicago release time zone.'
}

function Get-DateStamp {
    [CmdletBinding()]
    [OutputType([string])]
    param([datetime] $Utc)

    if ($Utc.Kind -ne [System.DateTimeKind]::Utc) {
        $Utc = $Utc.ToUniversalTime()
    }
    $central = [System.TimeZoneInfo]::ConvertTimeFromUtc($Utc, (Get-CentralTimeZone))
    return $central.ToString('yyyy.M.d', [System.Globalization.CultureInfo]::InvariantCulture)
}

function Get-NextRevision {
    [CmdletBinding()]
    [OutputType([int])]
    param([string] $DateStamp)

    $escapedDate = [regex]::Escape($DateStamp)
    $pattern = "^v$escapedDate\.(\d+)(-[A-Za-z0-9][A-Za-z0-9.-]*)?$"
    $tags = @(Invoke-Git -Arguments @('tag', '--list', "v$DateStamp.*"))
    $highest = -1
    foreach ($tag in $tags) {
        if ($tag -match $pattern) {
            $value = [int]$Matches[1]
            if ($value -gt $highest) {
                $highest = $value
            }
        }
    }
    return $highest + 1
}

function Write-OutputValue {
    [CmdletBinding()]
    [OutputType([void])]
    param([string] $Name, [string] $Value, [string] $OutputPath)

    $line = "$Name=$Value"
    Write-Host $line
    if (-not [string]::IsNullOrWhiteSpace($OutputPath)) {
        [IO.File]::AppendAllText($OutputPath, $line + [Environment]::NewLine)
    }
}













$resolvedRoot = (Resolve-Path -LiteralPath $RepoRoot).Path
Push-Location -LiteralPath $resolvedRoot
try {
    $head = (Get-FirstOutput -Value (Invoke-Git -Arguments @('rev-parse', 'HEAD'))).Trim()
    $tagArguments = @('describe', '--tags', '--abbrev=0', '--match', 'v*', 'HEAD')
    $latestTagOutput = Get-FirstOutput -Value (Invoke-Git -Arguments $tagArguments -AllowFailure)
    $latestTag = ''
    if (-not [string]::IsNullOrWhiteSpace($latestTagOutput)) {
        $latestTag = $latestTagOutput.Trim()
    }

    if ([string]::IsNullOrWhiteSpace($latestTag)) {
        $countArguments = @('rev-list', '--count', '--no-merges', 'HEAD')
    } else {
        $countArguments = @('rev-list', '--count', '--no-merges', "$latestTag..HEAD")
    }

    $commitCount = [int]((Get-FirstOutput -Value (Invoke-Git -Arguments $countArguments)).Trim())
    $hasChanges = $commitCount -gt 0
    $dateStamp = Get-DateStamp -Utc $NowUtc
    $revision = Get-NextRevision -DateStamp $dateStamp
    $nextTag = "v$dateStamp.$revision-beta"

    Write-OutputValue -Name 'has_changes' -Value $hasChanges.ToString().ToLowerInvariant() -OutputPath $OutputPath
    Write-OutputValue -Name 'commit_count' -Value ([string]$commitCount) -OutputPath $OutputPath
    Write-OutputValue -Name 'latest_tag' -Value $latestTag -OutputPath $OutputPath
    Write-OutputValue -Name 'head_sha' -Value $head -OutputPath $OutputPath
    Write-OutputValue -Name 'next_tag' -Value $nextTag -OutputPath $OutputPath
} finally {
    Pop-Location
}

exit 0
