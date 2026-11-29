# Set the password for an existing Auth user in the Goalpost Gazette Supabase project.
$ErrorActionPreference = 'Stop'
$projectRef = 'dqjaghfdyzxjwyyxljdu'

$adminUid = [guid](Read-Host 'Paste your Supabase User UID')
$secureKey = Read-Host 'Paste your Supabase secret or legacy service_role key' -AsSecureString
$securePassword = $null

try {
    $adminKey = [pscredential]::new('supabase', $secureKey).GetNetworkCredential().Password.Trim()
    $headers = @{ apikey = $adminKey }

    if ($adminKey.StartsWith('sb_publishable_')) {
        throw 'This is the publishable key used on Render. In Supabase Settings > API Keys, copy the Secret key (sb_secret_...) instead.'
    }
    if (-not $adminKey.StartsWith('sb_secret_')) {
        if ($adminKey -notmatch '^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$') {
            throw 'Copy an sb_secret_ key or the legacy service_role key from Supabase Settings > API Keys.'
        }

        try {
            $payload = $adminKey.Split('.')[1].Replace('-', '+').Replace('_', '/')
            $payload += '=' * ((4 - $payload.Length % 4) % 4)
            $claims = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($payload)) | ConvertFrom-Json
        } catch {
            throw 'The legacy key is incomplete. Copy the full service_role key from Supabase Settings > API Keys.'
        }
        # These decoded claims provide input feedback. Supabase validates the signature.
        if ($claims.role -cne 'service_role') {
            throw 'This key does not have the service_role. Copy the Secret key or the legacy service_role key.'
        }
        if ($claims.ref -cne $projectRef) {
            throw 'This key belongs to a different Supabase project.'
        }
        $headers.Authorization = "Bearer $adminKey"
    }

    $securePassword = Read-Host 'Enter your new blog password' -AsSecureString
    $adminPassword = [pscredential]::new('gazette', $securePassword).GetNetworkCredential().Password
    if ($adminPassword.Length -lt 12 -or [Text.Encoding]::UTF8.GetByteCount($adminPassword) -gt 72) {
        throw 'Choose a password with at least 12 characters and at most 72 UTF-8 bytes.'
    }

    $body = @{ password = $adminPassword } | ConvertTo-Json -Compress

    Invoke-RestMethod `
        -Method Put `
        -Uri "https://$projectRef.supabase.co/auth/v1/admin/users/$adminUid" `
        -Headers $headers `
        -UserAgent 'GoalpostGazette-AdminPassword/1.0' `
        -ContentType 'application/json' `
        -Body $body `
        -MaximumRedirection 0 | Out-Null

    Write-Host 'Password set. Sign in to the blog with your email and new password.'
} finally {
    $secureKey.Dispose()
    if ($null -ne $securePassword) { $securePassword.Dispose() }
    Remove-Variable adminKey, adminPassword, headers, body, payload, claims -ErrorAction SilentlyContinue
}
