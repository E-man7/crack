# Remove node_modules/.cache if it exists
if (Test-Path "node_modules\.cache") {
    Remove-Item -Recurse -Force "node_modules\.cache"
}

# Add more cache directories as needed, for example:
# if (Test-Path ".next") { Remove-Item -Recurse -Force ".next" }
# if (Test-Path "dist") { Remove-Item -Recurse -Force "dist" }

Write-Host "Cache cleared."
