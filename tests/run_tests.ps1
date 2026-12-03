$ErrorActionPreference = "Continue"

$RootDir = (Get-Location).Path
$GuardExe = Join-Path $RootDir "guard.exe"
$GuardWeakExe = Join-Path $RootDir "tests\guard_weak.exe"
$WorkBase = Join-Path $RootDir "tests\work"

if (Test-Path $WorkBase) {
    Remove-Item -Recurse -Force $WorkBase
}
New-Item -ItemType Directory -Force -Path $WorkBase | Out-Null

$TotalPass = 0
$TotalFail = 0
$Results = @()

function New-TestDir($name) {
    $d = Join-Path $WorkBase $name
    New-Item -ItemType Directory -Force -Path $d | Out-Null
    return $d
}

function Run-Guard($exe, $workDir, [string[]]$arguments) {
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $exe
    $psi.WorkingDirectory = $workDir
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.UseShellExecute = $false
    $escaped = $arguments | ForEach-Object {
        if ($_ -match '[\s\r\n]' -or $_ -eq '') { '"' + $_ + '"' } else { $_ }
    }
    $psi.Arguments = ($escaped -join ' ')
    $p = New-Object System.Diagnostics.Process
    $p.StartInfo = $psi
    [void]$p.Start()
    $stdout = $p.StandardOutput.ReadToEnd()
    $stderr = $p.StandardError.ReadToEnd()
    $p.WaitForExit()
    return [PSCustomObject]@{
        Code = $p.ExitCode
        Out  = $stdout
        Err  = $stderr
    }
}

function Record-Result($id, $passed, $detail) {
    if ($passed) {
        $script:TotalPass++
        $status = "PASS"
    } else {
        $script:TotalFail++
        $status = "FAIL"
    }
    Write-Output "[$status] $id : $detail"
    $script:Results += [PSCustomObject]@{ Id = $id; Status = $status; Detail = $detail }
}

function Write-CRLF($path, [string[]]$lines) {
    $content = ($lines -join "`r`n") + "`r`n"
    [System.IO.File]::WriteAllText($path, $content, [System.Text.UTF8Encoding]::new($false))
}

# T1: list with no commits
Write-Output "=== T1 ==="
$d = New-TestDir "T1"
$r = Run-Guard $GuardExe $d @("list")
Write-Output ("exit=$($r.Code) stdout=$($r.Out.Trim()) stderr=$($r.Err.Trim())")
Record-Result "T1" ($r.Code -eq 0 -and $r.Out.Trim() -eq "No commits yet") "list printed '$($r.Out.Trim())', exit=$($r.Code)"

# T2: commit missing file
Write-Output "=== T2 ==="
$d = New-TestDir "T2"
$r = Run-Guard $GuardExe $d @("commit", "missing.cpp")
Write-Output ("exit=$($r.Code) stdout=$($r.Out.Trim()) stderr=$($r.Err.Trim())")
Record-Result "T2" ($r.Code -eq 1 -and $r.Err.Trim() -eq "Error: cannot open file 'missing.cpp'") "stderr='$($r.Err.Trim())', exit=$($r.Code)"

# T3: valid .cpp -> GOOD, syntax error .cpp -> BAD, .txt -> UNKNOWN
Write-Output "=== T3 ==="
$d = New-TestDir "T3"
Write-CRLF (Join-Path $d "a.cpp") @("int main() {", "    return 0;", "}")
$r1 = Run-Guard $GuardExe $d @("commit", "a.cpp", "v1")
Write-Output ("valid cpp: exit=$($r1.Code) out=$($r1.Out.Trim())")
Write-CRLF (Join-Path $d "a.cpp") @("int main() {", "    return 0", "}")
$r2 = Run-Guard $GuardExe $d @("commit", "a.cpp", "v2")
Write-Output ("bad cpp:   exit=$($r2.Code) out=$($r2.Out.Trim())")
Write-CRLF (Join-Path $d "note.txt") @("hello world")
$r3 = Run-Guard $GuardExe $d @("commit", "note.txt")
Write-Output ("txt file:  exit=$($r3.Code) out=$($r3.Out.Trim())")
$ok = ($r1.Code -eq 0 -and $r1.Out.Trim() -eq "Commit 1 saved [GOOD]") -and
      ($r2.Code -eq 0 -and $r2.Out.Trim() -eq "Commit 2 saved [BAD]") -and
      ($r3.Code -eq 0 -and $r3.Out.Trim() -eq "Commit 3 saved [UNKNOWN]")
Record-Result "T3" $ok "GOOD / BAD / UNKNOWN statuses verified"

# T4: commit unchanged file -> No changes, blobs.dat & commits unchanged byte-for-byte
Write-Output "=== T4 ==="
$d = New-TestDir "T4"
Write-CRLF (Join-Path $d "a.txt") @("line 1", "line 2")
[void](Run-Guard $GuardExe $d @("commit", "a.txt"))
$blobsBefore = (Get-FileHash (Join-Path $d ".guard\blobs.dat") -Algorithm SHA256).Hash
$commitsBefore = (Get-ChildItem (Join-Path $d ".guard\commits") | Sort-Object Name | ForEach-Object { "$($_.Name):$((Get-FileHash $_.FullName -Algorithm SHA256).Hash)" }) -join ";"
$r = Run-Guard $GuardExe $d @("commit", "a.txt")
$blobsAfter = (Get-FileHash (Join-Path $d ".guard\blobs.dat") -Algorithm SHA256).Hash
$commitsAfter = (Get-ChildItem (Join-Path $d ".guard\commits") | Sort-Object Name | ForEach-Object { "$($_.Name):$((Get-FileHash $_.FullName -Algorithm SHA256).Hash)" }) -join ";"
Write-Output ("exit=$($r.Code) out=$($r.Out.Trim())")
Write-Output ("blobs same=$($blobsBefore -eq $blobsAfter) commits same=$($commitsBefore -eq $commitsAfter)")
Record-Result "T4" ($r.Code -eq 0 -and $r.Out.Trim() -eq "No changes since commit 1" -and $blobsBefore -eq $blobsAfter -and $commitsBefore -eq $commitsAfter) "unchanged commit wrote nothing"

# T5: dedup 100-line file, change 2 lines -> blobs.dat grows by 2
Write-Output "=== T5 ==="
$d = New-TestDir "T5"
$lines100 = 1..100 | ForEach-Object { "unique line number $_" }
Write-CRLF (Join-Path $d "big.txt") $lines100
[void](Run-Guard $GuardExe $d @("commit", "big.txt"))
$count1 = (Get-Content (Join-Path $d ".guard\blobs.dat")).Count
$lines100[9] = "modified line ten"
$lines100[49] = "modified line fifty"
Write-CRLF (Join-Path $d "big.txt") $lines100
[void](Run-Guard $GuardExe $d @("commit", "big.txt"))
$count2 = (Get-Content (Join-Path $d ".guard\blobs.dat")).Count
Write-Output ("blobs.dat lines before=$count1 after=$count2 diff=$($count2 - $count1)")
Record-Result "T5" ($count1 -eq 100 -and $count2 -eq 102) "blobs.dat grew from $count1 to $count2 (+2)"

# T6: rollback N restores byte-identical file (fc /b)
Write-Output "=== T6 ==="
$d = New-TestDir "T6"
Write-CRLF (Join-Path $d "f.txt") @("alpha", "beta`twith tab", "", "gamma")
Copy-Item (Join-Path $d "f.txt") (Join-Path $d "f_orig.txt")
[void](Run-Guard $GuardExe $d @("commit", "f.txt", "orig"))
Write-CRLF (Join-Path $d "f.txt") @("completely different")
[void](Run-Guard $GuardExe $d @("commit", "f.txt", "changed"))
$r = Run-Guard $GuardExe $d @("rollback", "f.txt", "1")
Write-Output ("rollback exit=$($r.Code) out=$($r.Out.Trim())")
$fcOut = cmd /c fc /b "`"$d\f.txt`"" "`"$d\f_orig.txt`""
$fcCode = $LASTEXITCODE
Write-Output ("fc exit=$fcCode output=$($fcOut -join ' ')")
Record-Result "T6" ($r.Code -eq 0 -and $fcCode -eq 0 -and $r.Out.Trim() -eq "Restored 'f.txt' to commit 1 [UNKNOWN]") "byte-identical restore via fc /b"

# T7: rollback --good with two different files
Write-Output "=== T7 ==="
$d = New-TestDir "T7"
Write-CRLF (Join-Path $d "a.cpp") @("int main() { return 1; }")
[void](Run-Guard $GuardExe $d @("commit", "a.cpp"))
Write-CRLF (Join-Path $d "b.cpp") @("int main() { return 2; }")
[void](Run-Guard $GuardExe $d @("commit", "b.cpp"))
Write-CRLF (Join-Path $d "a.cpp") @("int main() { return 3; }")
[void](Run-Guard $GuardExe $d @("commit", "a.cpp"))
Write-CRLF (Join-Path $d "b.cpp") @("int main() { return 4; }")
[void](Run-Guard $GuardExe $d @("commit", "b.cpp"))
Write-CRLF (Join-Path $d "a.cpp") @("int main() { broken }")
[void](Run-Guard $GuardExe $d @("commit", "a.cpp"))
$r = Run-Guard $GuardExe $d @("rollback", "a.cpp", "--good")
$contentA = (Get-Content (Join-Path $d "a.cpp") -Raw).Trim()
Write-Output ("exit=$($r.Code) out=$($r.Out.Trim()) content='$contentA'")
Record-Result "T7" ($r.Code -eq 0 -and $r.Out.Trim() -eq "Restored 'a.cpp' to commit 3 [GOOD]" -and $contentA -eq "int main() { return 3; }") "picked commit 3 (latest GOOD of a.cpp)"

# T8: auto-backup and undo rollback
Write-Output "=== T8 ==="
$d = New-TestDir "T8"
Write-CRLF (Join-Path $d "u.txt") @("v1")
[void](Run-Guard $GuardExe $d @("commit", "u.txt", "first"))
Write-CRLF (Join-Path $d "u.txt") @("unsaved work")
$r1 = Run-Guard $GuardExe $d @("rollback", "u.txt", "1")
Write-Output ("rollback1 exit=$($r1.Code) out=$($r1.Out.Trim())")
$rList = Run-Guard $GuardExe $d @("list")
Write-Output ("list:`n$($rList.Out.Trim())")
$r2 = Run-Guard $GuardExe $d @("rollback", "u.txt", "2")
$contentUndo = (Get-Content (Join-Path $d "u.txt") -Raw).Trim()
Write-Output ("rollback2 exit=$($r2.Code) out=$($r2.Out.Trim()) content='$contentUndo'")
$ok = ($r1.Code -eq 0 -and $r1.Out -match "Current state saved as commit 2" -and $r1.Out -match "Restored 'u.txt' to commit 1 \[UNKNOWN\]") -and
      ($rList.Out -match "2 \| u.txt \| UNKNOWN \| auto-backup before rollback to 1 \| 1 lines") -and
      ($r2.Code -eq 0 -and $contentUndo -eq "unsaved work")
Record-Result "T8" $ok "auto-backup created and undo restored modified content"

# T9: rollback when identical to latest commit -> no backup message, no new commit
Write-Output "=== T9 ==="
$d = New-TestDir "T9"
Write-CRLF (Join-Path $d "x.txt") @("one")
[void](Run-Guard $GuardExe $d @("commit", "x.txt"))
Write-CRLF (Join-Path $d "x.txt") @("two")
[void](Run-Guard $GuardExe $d @("commit", "x.txt"))
$r = Run-Guard $GuardExe $d @("rollback", "x.txt", "1")
$commitFiles = (Get-ChildItem (Join-Path $d ".guard\commits")).Count
Write-Output ("exit=$($r.Code) out=$($r.Out.Trim()) commitCount=$commitFiles")
Record-Result "T9" ($r.Code -eq 0 -and $r.Out.Trim() -eq "Restored 'x.txt' to commit 1 [UNKNOWN]" -and $commitFiles -eq 2) "no backup created when identical to latest"

# T10: invalid targets 0, -1, abc, 3x, 999
Write-Output "=== T10 ==="
$d = New-TestDir "T10"
Write-CRLF (Join-Path $d "x.txt") @("hello")
[void](Run-Guard $GuardExe $d @("commit", "x.txt"))
$badTargets = @("0", "-1", "abc", "3x")
$allOk = $true
foreach ($t in $badTargets) {
    $r = Run-Guard $GuardExe $d @("rollback", "x.txt", $t)
    Write-Output ("target '$t': exit=$($r.Code) stderr=$($r.Err.Trim())")
    if ($r.Code -ne 1 -or $r.Err.Trim() -ne "Error: '$t' is not a valid commit number") { $allOk = $false }
}
$r999 = Run-Guard $GuardExe $d @("rollback", "x.txt", "999")
Write-Output ("target '999': exit=$($r999.Code) stderr=$($r999.Err.Trim())")
if ($r999.Code -ne 1 -or $r999.Err.Trim() -ne "Error: commit 999 not found") { $allOk = $false }
Record-Result "T10" $allOk "all invalid targets rejected with exact errors"

# T11: rollback to commit belonging to another file
Write-Output "=== T11 ==="
$d = New-TestDir "T11"
Write-CRLF (Join-Path $d "a.txt") @("aaa")
[void](Run-Guard $GuardExe $d @("commit", "a.txt"))
Write-CRLF (Join-Path $d "b.txt") @("bbb")
[void](Run-Guard $GuardExe $d @("commit", "b.txt"))
$r = Run-Guard $GuardExe $d @("rollback", "b.txt", "1")
Write-Output ("exit=$($r.Code) stderr=$($r.Err.Trim())")
Record-Result "T11" ($r.Code -eq 1 -and $r.Err.Trim() -eq "Error: commit 1 belongs to 'a.txt', not 'b.txt'") "wrong-file rollback rejected"

# T12: status: matches latest / changed / matches OLDER commit / no commits
Write-Output "=== T12 ==="
$d = New-TestDir "T12"
Write-CRLF (Join-Path $d "s.txt") @("v1")
$rNo = Run-Guard $GuardExe $d @("status", "s.txt")
[void](Run-Guard $GuardExe $d @("commit", "s.txt"))
$rLatest = Run-Guard $GuardExe $d @("status", "s.txt")
Write-CRLF (Join-Path $d "s.txt") @("v2")
[void](Run-Guard $GuardExe $d @("commit", "s.txt"))
Write-CRLF (Join-Path $d "s.txt") @("v3 unsaved")
$rChanged = Run-Guard $GuardExe $d @("status", "s.txt")
Write-CRLF (Join-Path $d "s.txt") @("v1")
$rOlder = Run-Guard $GuardExe $d @("status", "s.txt")
Write-Output ("noCommits: $($rNo.Out.Trim())")
Write-Output ("latest:    $($rLatest.Out.Trim())")
Write-Output ("changed:   $($rChanged.Out.Trim())")
Write-Output ("older:     $($rOlder.Out.Trim())")
$ok = ($rNo.Code -eq 0 -and $rNo.Out.Trim() -eq "'s.txt' has no commits yet") -and
      ($rLatest.Code -eq 0 -and $rLatest.Out.Trim() -eq "Matches commit 1 [UNKNOWN]") -and
      ($rChanged.Code -eq 0 -and $rChanged.Out.Trim() -eq "Changed since the last commit (2)") -and
      ($rOlder.Code -eq 0 -and $rOlder.Out.Trim() -eq "Matches commit 1 [UNKNOWN]")
Record-Result "T12" $ok "all 4 status cases verified"

# T13: pin then list shows new name; pin missing commit gives error
Write-Output "=== T13 ==="
$d = New-TestDir "T13"
Write-CRLF (Join-Path $d "p.txt") @("hello")
[void](Run-Guard $GuardExe $d @("commit", "p.txt"))
$rPin = Run-Guard $GuardExe $d @("pin", "1", "release-1")
$rList = Run-Guard $GuardExe $d @("list")
$rMiss = Run-Guard $GuardExe $d @("pin", "9", "nope")
Write-Output ("pin:  exit=$($rPin.Code) out=$($rPin.Out.Trim())")
Write-Output ("list: $($rList.Out.Trim())")
Write-Output ("miss: exit=$($rMiss.Code) stderr=$($rMiss.Err.Trim())")
$ok = ($rPin.Code -eq 0 -and $rPin.Out.Trim() -eq "Commit 1 is now named 'release-1'") -and
      ($rList.Out.Trim() -eq "1 | p.txt | UNKNOWN | release-1 | 1 lines") -and
      ($rMiss.Code -eq 1 -and $rMiss.Err.Trim() -eq "Error: commit 9 not found")
Record-Result "T13" $ok "pin updated name and rejected missing commit"

# T14: corruption in blobs.dat and out-of-range ID in commit file
Write-Output "=== T14 ==="
$d = New-TestDir "T14"
Write-CRLF (Join-Path $d "c.txt") @("clean line")
[void](Run-Guard $GuardExe $d @("commit", "c.txt"))
$blobsPath = Join-Path $d ".guard\blobs.dat"
$origBlobs = [System.IO.File]::ReadAllText($blobsPath)
$corruptBlobs = $origBlobs.Replace("clean line", "clean linX")
[System.IO.File]::WriteAllText($blobsPath, $corruptBlobs)
$corruptHashBefore = (Get-FileHash $blobsPath -Algorithm SHA256).Hash
$rc1 = Run-Guard $GuardExe $d @("commit", "c.txt")
$rc2 = Run-Guard $GuardExe $d @("rollback", "c.txt", "1")
$rc3 = Run-Guard $GuardExe $d @("status", "c.txt")
$rc4 = Run-Guard $GuardExe $d @("show", "1")
$corruptHashAfter = (Get-FileHash $blobsPath -Algorithm SHA256).Hash
Write-Output ("commit:   exit=$($rc1.Code) err=$($rc1.Err.Trim())")
Write-Output ("rollback: exit=$($rc2.Code) err=$($rc2.Err.Trim())")
Write-Output ("status:   exit=$($rc3.Code) err=$($rc3.Err.Trim())")
Write-Output ("show:     exit=$($rc4.Code) err=$($rc4.Err.Trim())")
# Restore blobs.dat, then corrupt commit 1 with out-of-range ID 99
[System.IO.File]::WriteAllText($blobsPath, $origBlobs)
Write-CRLF (Join-Path $d "c.txt") @("keep me intact")
$commit1Path = Join-Path $d ".guard\commits\1.txt"
$commit1Text = [System.IO.File]::ReadAllText($commit1Path) + "99`n"
[System.IO.File]::WriteAllText($commit1Path, $commit1Text)
$rc5 = Run-Guard $GuardExe $d @("rollback", "c.txt", "1")
$afterWorking = (Get-Content (Join-Path $d "c.txt") -Raw).Trim()
Write-Output ("out-of-range rollback: exit=$($rc5.Code) err=$($rc5.Err.Trim()) file='$afterWorking'")
$ok = ($rc1.Code -eq 1 -and $rc1.Err -match "Error: blobs\.dat is corrupted \(line 1") -and
      ($rc2.Code -eq 1 -and $rc2.Err -match "Error: blobs\.dat is corrupted \(line 1") -and
      ($rc3.Code -eq 1 -and $rc3.Err -match "Error: blobs\.dat is corrupted \(line 1") -and
      ($rc4.Code -eq 1 -and $rc4.Err -match "Error: blobs\.dat is corrupted \(line 1") -and
      ($corruptHashBefore -eq $corruptHashAfter) -and
      ($rc5.Code -eq 1 -and $rc5.Err.Trim() -eq "Error: commit is corrupted (line ID 99 not found)") -and
      ($afterWorking -eq "keep me intact")
Record-Result "T14" $ok "blobs.dat and commit ID corruption handled safely"

# T15: -DGUARD_WEAK_HASH collision safety
Write-Output "=== T15 ==="
$d = New-TestDir "T15"
Write-CRLF (Join-Path $d "col.txt") @("AAAA", "BBBB")
Copy-Item (Join-Path $d "col.txt") (Join-Path $d "col_orig.txt")
$r1 = Run-Guard $GuardWeakExe $d @("commit", "col.txt")
$blobsLines = Get-Content (Join-Path $d ".guard\blobs.dat")
$commitLines = Get-Content (Join-Path $d ".guard\commits\1.txt")
Write-CRLF (Join-Path $d "col.txt") @("XXXX")
$r2 = Run-Guard $GuardWeakExe $d @("rollback", "col.txt", "1")
$fcOut = cmd /c fc /b "`"$d\col.txt`"" "`"$d\col_orig.txt`""
$fcCode = $LASTEXITCODE
Write-Output ("blobs.dat:`n$($blobsLines -join "`n")")
Write-Output ("commit 1:`n$($commitLines -join "`n")")
Write-Output ("rollback exit=$($r2.Code) fc=$fcCode")
$ok = ($r1.Code -eq 0 -and $blobsLines.Count -eq 2 -and $commitLines[3] -eq "1" -and $commitLines[4] -eq "0" -and $commitLines[5] -eq "1" -and $r2.Code -eq 0 -and $fcCode -eq 0)
Record-Result "T15" $ok "same-length lines stored as IDs 0 and 1, round-trip exact"

# T16: empty file commit, modify, rollback round trip
Write-Output "=== T16 ==="
$d = New-TestDir "T16"
[System.IO.File]::WriteAllBytes((Join-Path $d "empty.txt"), [byte[]]@())
$r1 = Run-Guard $GuardExe $d @("commit", "empty.txt")
Write-CRLF (Join-Path $d "empty.txt") @("now not empty")
$r2 = Run-Guard $GuardExe $d @("rollback", "empty.txt", "1")
$lenAfter = (Get-Item (Join-Path $d "empty.txt")).Length
Write-Output ("commit exit=$($r1.Code) out=$($r1.Out.Trim()) | rollback exit=$($r2.Code) out=$($r2.Out.Trim()) | bytes=$lenAfter")
Record-Result "T16" ($r1.Code -eq 0 -and $r2.Code -eq 0 -and $lenAfter -eq 0) "empty file round-trip returned 0 bytes"

# T17: "./a.cpp" and "a.cpp" share one history
Write-Output "=== T17 ==="
$d = New-TestDir "T17"
Write-CRLF (Join-Path $d "a.cpp") @("int main() { return 0; }")
$r1 = Run-Guard $GuardExe $d @("commit", "./a.cpp")
$r2 = Run-Guard $GuardExe $d @("commit", "a.cpp")
Write-CRLF (Join-Path $d "a.cpp") @("int main() { return 1; }")
$r3 = Run-Guard $GuardExe $d @("commit", "a.cpp")
$rList = Run-Guard $GuardExe $d @("list", "./a.cpp")
Write-Output ("c1: $($r1.Out.Trim()) | c2: $($r2.Out.Trim()) | c3: $($r3.Out.Trim())")
Write-Output ("list ./a.cpp:`n$($rList.Out.Trim())")
$listLines = ($rList.Out.Trim() -split "`r?`n")
$ok = ($r1.Out.Trim() -eq "Commit 1 saved [GOOD]") -and
      ($r2.Out.Trim() -eq "No changes since commit 1") -and
      ($r3.Out.Trim() -eq "Commit 2 saved [GOOD]") -and
      ($listLines.Count -eq 2)
Record-Result "T17" $ok "./a.cpp and a.cpp share one normalized history"

# T18: stats numbers verified by hand
Write-Output "=== T18 ==="
$d = New-TestDir "T18"
$rEmpty = Run-Guard $GuardExe $d @("stats")
Write-Output ("empty stats:`n$($rEmpty.Out.Trim())")
Write-CRLF (Join-Path $d "st.txt") @("a", "b", "c", "d")
[void](Run-Guard $GuardExe $d @("commit", "st.txt"))
Write-CRLF (Join-Path $d "st.txt") @("a", "b", "c", "e")
[void](Run-Guard $GuardExe $d @("commit", "st.txt"))
$rStats = Run-Guard $GuardExe $d @("stats")
Write-Output ("2-commit stats:`n$($rStats.Out.Trim())")
$expectedEmpty = "Commits: 0`nTotal lines referenced: 0`nUnique lines stored: 0`nSpace saved: 0.0%"
$expected2 = "Commits: 2`nTotal lines referenced: 8`nUnique lines stored: 5`nSpace saved: 37.5%"
$normEmpty = ($rEmpty.Out -replace "`r`n", "`n").Trim()
$norm2 = ($rStats.Out -replace "`r`n", "`n").Trim()
Record-Result "T18" ($normEmpty -eq $expectedEmpty -and $norm2 -eq $expected2) "stats match hand calculation (0.0% and 37.5%)"

# T19: show N output is identical to file content
Write-Output "=== T19 ==="
$d = New-TestDir "T19"
[System.IO.File]::WriteAllText((Join-Path $d "sh.txt"), "first line`nsecond`tline`n`nfourth line`n", [System.Text.UTF8Encoding]::new($false))
[void](Run-Guard $GuardExe $d @("commit", "sh.txt"))
$rShow = Run-Guard $GuardExe $d @("show", "1")
$origText = [System.IO.File]::ReadAllText((Join-Path $d "sh.txt"))
$shownNorm = $rShow.Out -replace "`r`n", "`n"
Write-Output ("show exit=$($rShow.Code) match=$($shownNorm -eq $origText)")
Record-Result "T19" ($rShow.Code -eq 0 -and $shownNorm -eq $origText) "show 1 output identical to original file (ignoring console CRLF)"

# T20: double quote in filename (Windows NTFS disallows ")
Write-Output "=== T20 ==="
$d = New-TestDir "T20"
$canCreateQuote = $false
try {
    [System.IO.File]::WriteAllText((Join-Path $d 'bad"name.cpp'), "int main() { return 0; }`r`n")
    $canCreateQuote = $true
} catch {
    Write-Output ("OS restriction confirmed: $($_.Exception.Message)")
}
if ($canCreateQuote) {
    $r = Run-Guard $GuardExe $d @("commit", 'bad"name.cpp')
    Write-Output ("exit=$($r.Code) out=$($r.Out.Trim())")
    Record-Result "T20" ($r.Code -eq 0 -and $r.Out.Trim() -eq "Commit 1 saved [UNKNOWN]") "double-quote filename committed as UNKNOWN"
} else {
    Write-Output '[SKIP/N/A] T20 : Windows OS does not allow double-quote characters in file names (guard still checks for double-quote in runBuildCheck)'
}

function Write-RawBytes($path, [string]$text) {
    $parent = Split-Path -Parent $path
    if ($parent -and -not (Test-Path $parent)) { New-Item -ItemType Directory -Force -Path $parent | Out-Null }
    [System.IO.File]::WriteAllBytes($path, [System.Text.Encoding]::UTF8.GetBytes($text))
}

function Get-GuardSnapshot($dir) {
    $g = Join-Path $dir ".guard"
    if (-not (Test-Path $g)) { return "NONE" }
    $items = Get-ChildItem -Path $g -Recurse -File | Sort-Object FullName | ForEach-Object {
        $rel = $_.FullName.Substring($g.Length)
        "${rel}:$((Get-FileHash $_.FullName -Algorithm SHA256).Hash)"
    }
    return ($items -join ";")
}

# N1 (F2): command safety + space in filename + case-insensitive .CPP
Write-Output "=== N1 ==="
$d = New-TestDir "N1"
$unsafeNames = @('a$b.cpp', 'a%b.cpp', 'a&b.cpp', "a'b.cpp", 'a$(b).cpp', '-x.cpp')
$n1Ok = $true
foreach ($fn in $unsafeNames) {
    Write-RawBytes (Join-Path $d $fn) "int main() { return 0; }`n"
    $r = Run-Guard $GuardExe $d @("commit", $fn)
    Write-Output ("unsafe '$fn': exit=$($r.Code) out=$($r.Out.Trim())")
    if ($r.Code -ne 0 -or $r.Out.Trim() -notmatch '\[UNKNOWN\]$') { $n1Ok = $false }
}
Write-RawBytes (Join-Path $d "a b.cpp") "int main() { return 0; }`n"
$rSpace = Run-Guard $GuardExe $d @("commit", "a b.cpp")
Write-Output ("space 'a b.cpp': exit=$($rSpace.Code) out=$($rSpace.Out.Trim())")
if ($rSpace.Code -ne 0 -or $rSpace.Out.Trim() -notmatch '\[GOOD\]$') { $n1Ok = $false }

Write-RawBytes (Join-Path $d "a.CPP") "int main() { return 0; }`n"
$rUpperGood = Run-Guard $GuardExe $d @("commit", "a.CPP")
Write-RawBytes (Join-Path $d "a.CPP") "int main() { broken }`n"
$rUpperBad = Run-Guard $GuardExe $d @("commit", "a.CPP")
Write-Output ("upper good: $($rUpperGood.Out.Trim()) | upper bad: $($rUpperBad.Out.Trim())")
if ($rUpperGood.Code -ne 0 -or $rUpperGood.Out.Trim() -notmatch '\[GOOD\]$') { $n1Ok = $false }
if ($rUpperBad.Code -ne 0 -or $rUpperBad.Out.Trim() -notmatch '\[BAD\]$') { $n1Ok = $false }
Record-Result "N1" $n1Ok "unsafe names -> UNKNOWN, space -> GOOD, .CPP -> GOOD/BAD"

# N2 (F3): no line breaks in commit name, pin name, file path
Write-Output "=== N2 ==="
$d = New-TestDir "N2"
Write-RawBytes (Join-Path $d "f.txt") "hello`n"
[void](Run-Guard $GuardExe $d @("commit", "f.txt", "ok"))
$snap1 = Get-GuardSnapshot $d
Write-RawBytes (Join-Path $d "f.txt") "hello2`n"
$rCN = Run-Guard $GuardExe $d @("commit", "f.txt", "bad`nname")
$snap2 = Get-GuardSnapshot $d
$rPN = Run-Guard $GuardExe $d @("pin", "1", "bad`nname")
$snap3 = Get-GuardSnapshot $d
$rFP = Run-Guard $GuardExe $d @("commit", "bad`npath.txt")
$snap4 = Get-GuardSnapshot $d
Write-Output ("commit name NL: exit=$($rCN.Code) err=$($rCN.Err.Trim()) unchanged=$($snap1 -eq $snap2)")
Write-Output ("pin name NL:    exit=$($rPN.Code) err=$($rPN.Err.Trim()) unchanged=$($snap1 -eq $snap3)")
Write-Output ("file path NL:   exit=$($rFP.Code) err=$($rFP.Err.Trim()) unchanged=$($snap1 -eq $snap4)")
$n2Ok = ($rCN.Code -eq 1 -and $rCN.Err.Trim() -eq "Error: commit name must not contain line breaks" -and $snap1 -eq $snap2) -and
        ($rPN.Code -eq 1 -and $rPN.Err.Trim() -eq "Error: commit name must not contain line breaks" -and $snap1 -eq $snap3) -and
        ($rFP.Code -eq 1 -and $rFP.Err.Trim() -eq "Error: file path must not contain line breaks" -and $snap1 -eq $snap4)
Record-Result "N2" $n2Ok "line breaks rejected in commit name, pin name, and file path"

# N3 (F1): byte-identical round trip for 9 edge cases on Windows
Write-Output "=== N3 ==="
$d = New-TestDir "N3"
$cases = @(
    @{ Name="no_final_nl";     Data="a`nb" },
    @{ Name="with_final_nl";   Data="a`nb`n" },
    @{ Name="empty";           Data="" },
    @{ Name="single_nl";       Data="`n" },
    @{ Name="double_nl";       Data="`n`n" },
    @{ Name="lf_multi";        Data="l1`nl2`nl3`n" },
    @{ Name="crlf_multi";      Data="l1`r`nl2`r`nl3`r`n" },
    @{ Name="mixed_eol";       Data="l1`nl2`r`nl3`n" },
    @{ Name="crlf_no_final";   Data="l1`r`nl2" }
)
$n3Ok = $true
$commitIdx = 0
foreach ($c in $cases) {
    $fn = "$($c.Name).txt"
    $fp = Join-Path $d $fn
    Write-RawBytes $fp $c.Data
    $origBytes = [System.IO.File]::ReadAllBytes($fp)
    $origHash = (Get-FileHash $fp -Algorithm SHA256).Hash
    $rc = Run-Guard $GuardExe $d @("commit", $fn)
    $commitIdx++
    Write-RawBytes $fp "junk"
    $rr = Run-Guard $GuardExe $d @("rollback", $fn, "$commitIdx")
    $commitIdx++ # auto-backup created for "junk"
    $newBytes = [System.IO.File]::ReadAllBytes($fp)
    $newHash = (Get-FileHash $fp -Algorithm SHA256).Hash
    $same = ($origHash -eq $newHash -and $origBytes.Length -eq $newBytes.Length)
    if ($c.Name -eq "lf_multi" -and ($newBytes -contains 13)) { $same = $false }
    if ($c.Name -eq "crlf_multi" -and -not ($newBytes -contains 13)) { $same = $false }
    Write-Output ("case $($c.Name): commit=$($rc.Code) rollback=$($rr.Code) len=$($newBytes.Length) exact=$same")
    if (-not $same -or $rc.Code -ne 0 -or $rr.Code -ne 0) { $n3Ok = $false }
}
Record-Result "N3" $n3Ok "all 9 byte-fidelity round trips exact on Windows (LF stayed LF, CRLF stayed CRLF)"

# N4 (F1): differing only by final newline
Write-Output "=== N4 ==="
$d = New-TestDir "N4"
$fp = Join-Path $d "nl.txt"
Write-RawBytes $fp "hello`n"
$h1 = (Get-FileHash $fp -Algorithm SHA256).Hash
$rc1 = Run-Guard $GuardExe $d @("commit", "nl.txt")
Write-RawBytes $fp "hello"
$h2 = (Get-FileHash $fp -Algorithm SHA256).Hash
$rSt = Run-Guard $GuardExe $d @("status", "nl.txt")
$rc2 = Run-Guard $GuardExe $d @("commit", "nl.txt")
[void](Run-Guard $GuardExe $d @("rollback", "nl.txt", "1"))
$h1After = (Get-FileHash $fp -Algorithm SHA256).Hash
[void](Run-Guard $GuardExe $d @("rollback", "nl.txt", "2"))
$h2After = (Get-FileHash $fp -Algorithm SHA256).Hash
Write-Output ("status=$($rSt.Out.Trim()) | c2=$($rc2.Out.Trim()) | h1Match=$($h1 -eq $h1After) | h2Match=$($h2 -eq $h2After)")
$n4Ok = ($rSt.Out.Trim() -eq "Changed since the last commit (1)") -and
        ($rc2.Out.Trim() -eq "Commit 2 saved [UNKNOWN]") -and
        ($h1 -eq $h1After) -and ($h2 -eq $h2After)
Record-Result "N4" $n4Ok "final-newline difference detected by status/commit and restored accurately"

# N5 (F1): show N for no-final-newline commit
Write-Output "=== N5 ==="
$d = New-TestDir "N5"
Write-RawBytes (Join-Path $d "nofinal.txt") "line1`nline2"
[void](Run-Guard $GuardExe $d @("commit", "nofinal.txt"))
$rShow = Run-Guard $GuardExe $d @("show", "1")
$shownNorm = $rShow.Out -replace "`r`n", "`n"
Write-Output ("show exit=$($rShow.Code) exactMatch=$($shownNorm -eq "line1`nline2") endsWithNL=$($shownNorm.EndsWith("`n"))")
Record-Result "N5" ($rShow.Code -eq 0 -and $shownNorm -eq "line1`nline2" -and -not $shownNorm.EndsWith("`n")) "show 1 preserved missing final newline"

# N6 (F6): stats never negative after deleting commit 1
Write-Output "=== N6 ==="
$d = New-TestDir "N6"
$ten = (1..10 | ForEach-Object { "line $_" }) -join "`n"
Write-RawBytes (Join-Path $d "a.txt") ($ten + "`n")
[void](Run-Guard $GuardExe $d @("commit", "a.txt"))
Write-RawBytes (Join-Path $d "a.txt") "only one`n"
[void](Run-Guard $GuardExe $d @("commit", "a.txt"))
Remove-Item (Join-Path $d ".guard\commits\1.txt")
$rStats = Run-Guard $GuardExe $d @("stats")
Write-Output ("stats after delete 1.txt:`n$($rStats.Out.Trim())")
$normS = ($rStats.Out -replace "`r`n", "`n").Trim()
$expS = "Commits: 1`nTotal lines referenced: 1`nUnique lines stored: 1`nSpace saved: 0.0%"
Record-Result "N6" ($rStats.Code -eq 0 -and $normS -eq $expS) "stats is 0.0% (never negative) after deleting commit 1"

# N7 (F7): commit and status on a folder
Write-Output "=== N7 ==="
$d = New-TestDir "N7"
New-Item -ItemType Directory -Force -Path (Join-Path $d "adir") | Out-Null
$rC = Run-Guard $GuardExe $d @("commit", "adir")
$rS = Run-Guard $GuardExe $d @("status", "adir")
$noCommits = -not (Test-Path (Join-Path $d ".guard\commits"))
Write-Output ("commit dir: exit=$($rC.Code) err=$($rC.Err.Trim()) | status dir: exit=$($rS.Code) err=$($rS.Err.Trim()) | noCommits=$noCommits")
$n7Ok = ($rC.Code -eq 1 -and $rC.Err.Trim() -eq "Error: cannot open file 'adir'") -and
        ($rS.Code -eq 1 -and $rS.Err.Trim() -eq "Error: cannot open file 'adir'") -and $noCommits
Record-Result "N7" $n7Ok "directory rejected by commit and status"

# N8 (F8): rollback into a missing folder
Write-Output "=== N8 ==="
$d = New-TestDir "N8"
Write-RawBytes (Join-Path $d "src\app.txt") "nested content`n"
$origHash = (Get-FileHash (Join-Path $d "src\app.txt") -Algorithm SHA256).Hash
[void](Run-Guard $GuardExe $d @("commit", "src/app.txt"))
Remove-Item -Recurse -Force (Join-Path $d "src")
$rR = Run-Guard $GuardExe $d @("rollback", "src/app.txt", "1")
$exists = Test-Path (Join-Path $d "src\app.txt")
$newHash = if ($exists) { (Get-FileHash (Join-Path $d "src\app.txt") -Algorithm SHA256).Hash } else { "" }
Write-Output ("rollback exit=$($rR.Code) out=$($rR.Out.Trim()) exists=$exists hashMatch=$($origHash -eq $newHash)")
Record-Result "N8" ($rR.Code -eq 0 -and $exists -and $origHash -eq $newHash) "missing parent folder recreated and file restored"

# N9 (F4, F5): gaps in commit numbers, ignore 9.txt.guard_tmp, no leftover *.guard_tmp
Write-Output "=== N9 ==="
$d = New-TestDir "N9"
Write-RawBytes (Join-Path $d "g.txt") "v1`n"; [void](Run-Guard $GuardExe $d @("commit", "g.txt"))
Write-RawBytes (Join-Path $d "g.txt") "v2`n"; [void](Run-Guard $GuardExe $d @("commit", "g.txt"))
Write-RawBytes (Join-Path $d "g.txt") "v3`n"; [void](Run-Guard $GuardExe $d @("commit", "g.txt"))
Remove-Item (Join-Path $d ".guard\commits\2.txt")
Write-RawBytes (Join-Path $d "g.txt") "v4`n"
$rc4 = Run-Guard $GuardExe $d @("commit", "g.txt")
$rc4Same = Run-Guard $GuardExe $d @("commit", "g.txt")
$rList = Run-Guard $GuardExe $d @("list")
Write-RawBytes (Join-Path $d ".guard\commits\9.txt.guard_tmp") "dummy"
Write-RawBytes (Join-Path $d "g.txt") "v5`n"
$rc5 = Run-Guard $GuardExe $d @("commit", "g.txt")
Remove-Item (Join-Path $d ".guard\commits\9.txt.guard_tmp")
[void](Run-Guard $GuardExe $d @("pin", "5", "five"))
[void](Run-Guard $GuardExe $d @("rollback", "g.txt", "1"))
$leftoverTmp = Get-ChildItem -Path $d -Recurse -Filter "*.guard_tmp"
Write-Output ("c4=$($rc4.Out.Trim()) | same=$($rc4Same.Out.Trim()) | c5=$($rc5.Out.Trim()) | tmpCount=$($leftoverTmp.Count)")
Write-Output ("list:`n$($rList.Out.Trim())")
$listLines = ($rList.Out.Trim() -split "`r?`n")
$n9Ok = ($rc4.Out.Trim() -eq "Commit 4 saved [UNKNOWN]") -and
        ($rc4Same.Out.Trim() -eq "No changes since commit 4") -and
        ($listLines.Count -eq 3 -and $listLines[0].StartsWith("1 |") -and $listLines[1].StartsWith("3 |") -and $listLines[2].StartsWith("4 |")) -and
        ($rc5.Out.Trim() -eq "Commit 5 saved [UNKNOWN]") -and
        ($leftoverTmp.Count -eq 0)
Record-Result "N9" $n9Ok "gaps handled, dummy .guard_tmp ignored, no leftover .guard_tmp"

# N10 (F12): pin with empty string stores "-"
Write-Output "=== N10 ==="
$d = New-TestDir "N10"
Write-RawBytes (Join-Path $d "p.txt") "hi`n"
[void](Run-Guard $GuardExe $d @("commit", "p.txt", "oldname"))
$rPin = Run-Guard $GuardExe $d @("pin", "1", "")
$rList = Run-Guard $GuardExe $d @("list")
Write-Output ("pin: exit=$($rPin.Code) out=$($rPin.Out.Trim()) | list: $($rList.Out.Trim())")
$n10Ok = ($rPin.Code -eq 0 -and $rPin.Out.Trim() -eq "Commit 1 is now named '-'") -and
         ($rList.Out.Trim() -eq "1 | p.txt | UNKNOWN | - | 1 lines")
Record-Result "N10" $n10Ok "pin with empty name stores '-'"

# N11 (F9): corrupted commit warnings and errors
Write-Output "=== N11 ==="
$d = New-TestDir "N11"
Write-RawBytes (Join-Path $d "f.txt") "v1`n"; [void](Run-Guard $GuardExe $d @("commit", "f.txt"))
Write-RawBytes (Join-Path $d "f.txt") "v2`n"; [void](Run-Guard $GuardExe $d @("commit", "f.txt"))
$c2 = Join-Path $d ".guard\commits\2.txt"
$c2Orig = [System.IO.File]::ReadAllText($c2)
[System.IO.File]::WriteAllText($c2, $c2Orig + "notanumber`n", [System.Text.UTF8Encoding]::new($false))
$rList = Run-Guard $GuardExe $d @("list")
$rStat = Run-Guard $GuardExe $d @("status", "f.txt")
$rStats = Run-Guard $GuardExe $d @("stats")
$rShow2 = Run-Guard $GuardExe $d @("show", "2")
$rPin2 = Run-Guard $GuardExe $d @("pin", "2", "x")
$rRb2 = Run-Guard $GuardExe $d @("rollback", "f.txt", "2")
$rShow99 = Run-Guard $GuardExe $d @("show", "99")
# Additional corruption variants
Write-RawBytes (Join-Path $d ".guard\commits\3.txt") "f.txt`nWEIRD`n-`n1`n0`n"
Write-RawBytes (Join-Path $d ".guard\commits\4.txt") "f.txt`nUNKNOWN`n-`n2`n0`n"
Write-RawBytes (Join-Path $d ".guard\commits\5.txt") "`nUNKNOWN`n-`n1`n0`n"
$rBadSt = Run-Guard $GuardExe $d @("show", "3")
$rBadFl = Run-Guard $GuardExe $d @("show", "4")
$rEmptyP = Run-Guard $GuardExe $d @("show", "5")
Write-Output ("list warn=$($rList.Err.Trim()) | status warn=$($rStat.Err.Trim()) | stats warn=$($rStats.Err.Trim())")
Write-Output ("show2=$($rShow2.Err.Trim()) | pin2=$($rPin2.Err.Trim()) | rb2=$($rRb2.Err.Trim()) | show99=$($rShow99.Err.Trim())")
Write-Output ("badStatus=$($rBadSt.Err.Trim()) | badFlag=$($rBadFl.Err.Trim()) | emptyPath=$($rEmptyP.Err.Trim())")
$warn2 = "Warning: commit 2 is corrupted and was skipped"
$n11Ok = ($rList.Code -eq 0 -and $rList.Err.Trim() -eq $warn2 -and $rList.Out -match "1 \| f\.txt") -and
         ($rStat.Code -eq 0 -and $rStat.Err.Trim() -eq $warn2) -and
         ($rStats.Code -eq 0 -and $rStats.Err.Trim() -eq $warn2) -and
         ($rShow2.Code -eq 1 -and $rShow2.Err.Trim() -eq "Error: commit 2 is corrupted") -and
         ($rPin2.Code -eq 1 -and $rPin2.Err.Trim() -eq "Error: commit 2 is corrupted") -and
         ($rRb2.Code -eq 1 -and $rRb2.Err.Trim() -eq "Error: commit 2 is corrupted") -and
         ($rShow99.Code -eq 1 -and $rShow99.Err.Trim() -eq "Error: commit 99 not found") -and
         ($rBadSt.Code -eq 1 -and $rBadSt.Err.Trim() -eq "Error: commit 3 is corrupted") -and
         ($rBadFl.Code -eq 1 -and $rBadFl.Err.Trim() -eq "Error: commit 4 is corrupted") -and
         ($rEmptyP.Code -eq 1 -and $rEmptyP.Err.Trim() -eq "Error: commit 5 is corrupted")
Record-Result "N11" $n11Ok "corrupted commits warn on list/status/stats and error on show/pin/rollback"

# N12 (F10): auto-backup skips if matching ANY existing commit
Write-Output "=== N12 ==="
$d = New-TestDir "N12"
Write-RawBytes (Join-Path $d "f.txt") "v1`n"; [void](Run-Guard $GuardExe $d @("commit", "f.txt"))
Write-RawBytes (Join-Path $d "f.txt") "v2`n"; [void](Run-Guard $GuardExe $d @("commit", "f.txt"))
$r1 = Run-Guard $GuardExe $d @("rollback", "f.txt", "1")
$r2 = Run-Guard $GuardExe $d @("rollback", "f.txt", "1")
$cntAfter2 = (Get-ChildItem (Join-Path $d ".guard\commits")).Count
Write-RawBytes (Join-Path $d "f.txt") "v3`n"
$r3 = Run-Guard $GuardExe $d @("rollback", "f.txt", "1")
$cntAfter3 = (Get-ChildItem (Join-Path $d ".guard\commits")).Count
Write-Output ("rb1=$($r1.Out.Trim()) | rb2=$($r2.Out.Trim()) | cnt2=$cntAfter2 | rb3=$($r3.Out.Trim()) | cnt3=$cntAfter3")
$n12Ok = ($r1.Out.Trim() -eq "Restored 'f.txt' to commit 1 [UNKNOWN]") -and
         ($r2.Out.Trim() -eq "Restored 'f.txt' to commit 1 [UNKNOWN]") -and
         ($cntAfter2 -eq 2) -and
         ($r3.Out -match "Current state saved as commit 3") -and
         ($cntAfter3 -eq 3)
Record-Result "N12" $n12Ok "no duplicate auto-backup on repeated rollback; backup created for uncommitted v3"

# N13 (F11): path normalization (relative, sub/.., full path, outside folder, Windows case-insensitive)
Write-Output "=== N13 ==="
$d = New-TestDir "N13"
$sub = Join-Path $d "worksub"
New-Item -ItemType Directory -Force -Path $sub | Out-Null
Write-RawBytes (Join-Path $sub "a.txt") "hello`n"
Write-RawBytes (Join-Path $d "x.txt") "outside`n"
$fullA = Join-Path $sub "a.txt"
$fullX = Join-Path $d "x.txt"
$rc1 = Run-Guard $GuardExe $sub @("commit", "a.txt")
$rc2 = Run-Guard $GuardExe $sub @("commit", "./a.txt")
$rc3 = Run-Guard $GuardExe $sub @("commit", "sub/../a.txt")
$rc4 = Run-Guard $GuardExe $sub @("commit", $fullA)
$rc5 = Run-Guard $GuardExe $sub @("commit", "A.TXT")
$rl1 = Run-Guard $GuardExe $sub @("list", "a.txt")
$rl2 = Run-Guard $GuardExe $sub @("list", $fullA)
$rx1 = Run-Guard $GuardExe $sub @("commit", "../x.txt")
$rx2 = Run-Guard $GuardExe $sub @("commit", $fullX)
Write-Output ("a.txt=$($rc1.Out.Trim()) | ./a=$($rc2.Out.Trim()) | sub/..=$($rc3.Out.Trim()) | full=$($rc4.Out.Trim()) | A.TXT=$($rc5.Out.Trim())")
Write-Output ("list match=$($rl1.Out -eq $rl2.Out) | ../x=$($rx1.Out.Trim()) | fullX=$($rx2.Out.Trim())")
$n13Ok = ($rc1.Out.Trim() -eq "Commit 1 saved [UNKNOWN]") -and
         ($rc2.Out.Trim() -eq "No changes since commit 1") -and
         ($rc3.Out.Trim() -eq "No changes since commit 1") -and
         ($rc4.Out.Trim() -eq "No changes since commit 1") -and
         ($rc5.Out.Trim() -eq "No changes since commit 1") -and
         ($rl1.Out -eq $rl2.Out) -and
         ($rx1.Out.Trim() -eq "Commit 2 saved [UNKNOWN]") -and
         ($rx2.Out.Trim() -eq "No changes since commit 2")
Record-Result "N13" $n13Ok "all path spellings (relative, .., full, outside, uppercase) normalized to one history"

# N14 (F1, F14): no '\r' in blobs.dat or commit files when committed text has none
Write-Output "=== N14 ==="
$d = New-TestDir "N14"
Write-RawBytes (Join-Path $d "lf.txt") "one`ntwo`n"
[void](Run-Guard $GuardExe $d @("commit", "lf.txt", "clean"))
$blobsBytes = [System.IO.File]::ReadAllBytes((Join-Path $d ".guard\blobs.dat"))
$commitBytes = [System.IO.File]::ReadAllBytes((Join-Path $d ".guard\commits\1.txt"))
$hasCr = ($blobsBytes -contains 13) -or ($commitBytes -contains 13)
Write-Output ("blobs has CR=$($blobsBytes -contains 13) | commit1 has CR=$($commitBytes -contains 13)")
Record-Result "N14" (-not $hasCr) "no CR bytes in blobs.dat or commit files"

# N15 (F13): do not clobber existing <file>.guard_tmp
Write-Output "=== N15 ==="
$d = New-TestDir "N15"
Write-RawBytes (Join-Path $d "f.txt") "v1`n"
[void](Run-Guard $GuardExe $d @("commit", "f.txt"))
Write-RawBytes (Join-Path $d "f.txt") "modified`n"
Write-RawBytes (Join-Path $d "f.txt.guard_tmp") "precious"
$r = Run-Guard $GuardExe $d @("rollback", "f.txt", "1")
$tmpContent = [System.IO.File]::ReadAllText((Join-Path $d "f.txt.guard_tmp"))
$fContent = [System.IO.File]::ReadAllText((Join-Path $d "f.txt"))
$cnt = (Get-ChildItem (Join-Path $d ".guard\commits")).Count
Write-Output ("exit=$($r.Code) err=$($r.Err.Trim()) | tmp='$tmpContent' | f='$($fContent.Trim())' | commits=$cnt")
$n15Ok = ($r.Code -eq 1 -and $r.Err.Trim() -eq "Error: temporary file 'f.txt.guard_tmp' already exists, remove it and try again") -and
         ($tmpContent -eq "precious" -and $fContent -eq "modified`n" -and $cnt -eq 1)
Record-Result "N15" $n15Ok "existing .guard_tmp protected, working file untouched, no backup created"

# N16 (F14): show abc with corrupted store prints "not a valid commit number"
Write-Output "=== N16 ==="
$d = New-TestDir "N16"
New-Item -ItemType Directory -Force -Path (Join-Path $d ".guard") | Out-Null
Write-RawBytes (Join-Path $d ".guard\blobs.dat") "corrupted_line_no_tab`n"
$r = Run-Guard $GuardExe $d @("show", "abc")
Write-Output ("exit=$($r.Code) err=$($r.Err.Trim())")
Record-Result "N16" ($r.Code -eq 1 -and $r.Err.Trim() -eq "Error: 'abc' is not a valid commit number") "show validates commit number before loading store"

# N17: differential test (main_before vs main, standard and weak hash)
Write-Output "=== N17 ==="
$GuardBeforeExe = Join-Path $RootDir "tests\guard_before.exe"
$GuardBeforeWeakExe = Join-Path $RootDir "tests\guard_before_weak.exe"
function Run-DiffScenario($exeOld, $exeNew, $tag) {
    $dOld = New-TestDir "N17_${tag}_old"
    $dNew = New-TestDir "N17_${tag}_new"
    $outOld = @(); $outNew = @()
    foreach ($pair in @(@($dOld, $exeOld, [ref]$outOld), @($dNew, $exeNew, [ref]$outNew))) {
        $dir = $pair[0]; $exe = $pair[1]; $acc = $pair[2]
        Write-RawBytes (Join-Path $dir "a.txt") "AAAA`nBBBB`n"
        $acc.Value += (Run-Guard $exe $dir @("commit", "a.txt", "init")).Out
        Write-RawBytes (Join-Path $dir "a.txt") "AAAA`nCCCC`n"
        $acc.Value += (Run-Guard $exe $dir @("commit", "a.txt", "second")).Out
        $acc.Value += (Run-Guard $exe $dir @("pin", "1", "v1")).Out
        $acc.Value += (Run-Guard $exe $dir @("status", "a.txt")).Out
        $acc.Value += (Run-Guard $exe $dir @("rollback", "a.txt", "1")).Out
        $acc.Value += (Run-Guard $exe $dir @("list")).Out
    }
    $stdoutSame = (($outOld -join "") -replace "`r`n", "`n") -eq (($outNew -join "") -replace "`r`n", "`n")
    $bOld = ([System.IO.File]::ReadAllText((Join-Path $dOld ".guard\blobs.dat")) -replace "`r`n", "`n")
    $bNew = ([System.IO.File]::ReadAllText((Join-Path $dNew ".guard\blobs.dat")) -replace "`r`n", "`n")
    $blobsSame = ($bOld -eq $bNew)
    $commitsSame = $true
    foreach ($n in @(1, 2)) {
        $cOld = ([System.IO.File]::ReadAllText((Join-Path $dOld ".guard\commits\$n.txt")) -replace "`r`n", "`n")
        $cNewLines = ([System.IO.File]::ReadAllText((Join-Path $dNew ".guard\commits\$n.txt")) -replace "`r`n", "`n") -split "`n"
        # remove header line 4 (index 3)
        $cNewStripped = (@($cNewLines[0..2]) + @($cNewLines[4..($cNewLines.Length - 1)])) -join "`n"
        if ($cOld -ne $cNewStripped) { $commitsSame = $false }
    }
    return [PSCustomObject]@{
        Tag  = $tag
        Ok   = ($stdoutSame -and $blobsSame -and $commitsSame)
        Info = "diff $tag : stdoutSame=$stdoutSame blobsSame=$blobsSame commitsSame=$commitsSame"
    }
}
$n17Std = Run-DiffScenario $GuardBeforeExe $GuardExe "std"
$n17Weak = Run-DiffScenario $GuardBeforeWeakExe $GuardWeakExe "weak"
Write-Output $n17Std.Info
Write-Output $n17Weak.Info
Record-Result "N17" ($n17Std.Ok -and $n17Weak.Ok) "differential check passed for both standard and weak-hash builds"

# N18: static checks on main.cpp
Write-Output "=== N18 ==="
$src = [System.IO.File]::ReadAllText((Join-Path $RootDir "main.cpp"))
$codeOnly = ($src -replace '//[^\r\n]*', '') -replace '"([^"\\]|\\.)*"', '""'
$forbidden = @('\btemplate\b', '\bclass\b', '\bauto\b', '\bunique_ptr\b', '\bshared_ptr\b', '\bweak_ptr\b', '\boptional\b', '\bvariant\b', '\bregex\b', '\bthread\b', '\bgoto\b', '#define\b')
$foundForbidden = @()
foreach ($pat in $forbidden) {
    if ($codeOnly -match $pat) { $foundForbidden += $pat }
}
$hasSysErr = $src -match '#include <system_error>'
$hasInitNum = $src -match 'int number = 0;'
$srcLines = $src -split "`r?`n"
$fnCount = 0; $missingComments = @()
for ($i = 0; $i -lt $srcLines.Length; $i++) {
    if ($srcLines[$i] -match '^(bool|int|size_t|uint64_t|std::string|void)\s+[a-zA-Z_][a-zA-Z0-9_]*\s*\(.*\)\s*\{$') {
        $fnCount++
        if ($i -eq 0 -or $srcLines[$i - 1] -notmatch '^\s*//') {
            $missingComments += "line $($i+1): $($srcLines[$i])"
        }
    }
}
Write-Output ("forbiddenFound=$($foundForbidden.Count) hasSysErr=$hasSysErr hasInitNum=$hasInitNum functions=$fnCount missingComments=$($missingComments.Count)")
Record-Result "N18" ($foundForbidden.Count -eq 0 -and $hasSysErr -and $hasInitNum -and $fnCount -gt 0 -and $missingComments.Count -eq 0) "static checks passed (0 forbidden constructs, <system_error>, number = 0, $fnCount/$fnCount functions commented)"

# P1 (POSIX only)
Write-Output "=== P1 ==="
Write-Output "[SKIP/N/A] P1 : POSIX-only test (chmod 755/644/600/700 + stat); running on Windows"

# P2 (POSIX only)
Write-Output "=== P2 ==="
Write-Output "[SKIP/N/A] P2 : POSIX-only test (mode preserved with auto-backup); running on Windows"

# P3: rollback of a deleted file -> recreated with right bytes, exit 0, no warning
Write-Output "=== P3 ==="
$d = New-TestDir "P3"
$fp = Join-Path $d "del.txt"
Write-RawBytes $fp "line1`nline2`n"
$origHash = (Get-FileHash $fp -Algorithm SHA256).Hash
[void](Run-Guard $GuardExe $d @("commit", "del.txt"))
Remove-Item $fp -Force
$r = Run-Guard $GuardExe $d @("rollback", "del.txt", "1")
$exists = Test-Path $fp
$newHash = if ($exists) { (Get-FileHash $fp -Algorithm SHA256).Hash } else { "" }
Write-Output ("exit=$($r.Code) out=$($r.Out.Trim()) stderr='$($r.Err.Trim())' exists=$exists hashMatch=$($origHash -eq $newHash)")
Record-Result "P3" ($r.Code -eq 0 -and $r.Err -eq "" -and $exists -and $origHash -eq $newHash) "deleted file restored with exact bytes, exit 0, no warning"

# P4 (Windows): normal rollback + read-only rollback observed behavior
Write-Output "=== P4 ==="
$d = New-TestDir "P4"
$fp = Join-Path $d "ro.txt"
Write-RawBytes $fp "v1 content`n"
$h1 = (Get-FileHash $fp -Algorithm SHA256).Hash
[void](Run-Guard $GuardExe $d @("commit", "ro.txt"))
Write-RawBytes $fp "v2 content`n"
$h2 = (Get-FileHash $fp -Algorithm SHA256).Hash
[void](Run-Guard $GuardExe $d @("commit", "ro.txt"))
$rNorm = Run-Guard $GuardExe $d @("rollback", "ro.txt", "1")
$hAfterNorm = (Get-FileHash $fp -Algorithm SHA256).Hash
$normOk = ($rNorm.Code -eq 0 -and $hAfterNorm -eq $h1)
Write-Output ("normal rollback: exit=$($rNorm.Code) hashMatch=$($hAfterNorm -eq $h1)")
# Now set read-only and rollback to commit 2
Set-ItemProperty -Path $fp -Name IsReadOnly -Value $true
$rRO = Run-Guard $GuardExe $d @("rollback", "ro.txt", "2")
$hAfterRO = (Get-FileHash $fp -Algorithm SHA256).Hash
$isROAfter = (Get-Item $fp).IsReadOnly
$tmpLeft = Get-ChildItem -Path $d -Filter "*.guard_tmp"
$fileNotCorrupt = ($hAfterRO -eq $h1 -or $hAfterRO -eq $h2)
Write-Output ("readonly rollback: exit=$($rRO.Code) out='$($rRO.Out.Trim())' err='$($rRO.Err.Trim())' isROAfter=$isROAfter matchesV1=$($hAfterRO -eq $h1) matchesV2=$($hAfterRO -eq $h2) tmpLeft=$($tmpLeft.Count)")
# Clean up read-only attribute so work dir can be deleted later
Set-ItemProperty -Path $fp -Name IsReadOnly -Value $false
foreach ($tf in $tmpLeft) { Set-ItemProperty -Path $tf.FullName -Name IsReadOnly -Value $false }
Record-Result "P4" ($normOk -and $fileNotCorrupt -and $tmpLeft.Count -eq 0) "normal rollback exact; read-only rollback did not corrupt file and left 0 .guard_tmp files"

# P5: differential against main_before_perms.cpp
Write-Output "=== P5 ==="
$GuardBeforePermsExe = Join-Path $RootDir "tests\guard_before_perms.exe"
$dOld = New-TestDir "P5_old"
$dNew = New-TestDir "P5_new"
$outOld = @(); $outNew = @()
foreach ($pair in @(@($dOld, $GuardBeforePermsExe, [ref]$outOld), @($dNew, $GuardExe, [ref]$outNew))) {
    $dir = $pair[0]; $exe = $pair[1]; $acc = $pair[2]
    Write-RawBytes (Join-Path $dir "f.txt") "alpha`nbeta`n"
    $acc.Value += (Run-Guard $exe $dir @("commit", "f.txt", "first")).Out
    Write-RawBytes (Join-Path $dir "f.txt") "alpha`ngamma`n"
    $acc.Value += (Run-Guard $exe $dir @("commit", "f.txt", "second")).Out
    $acc.Value += (Run-Guard $exe $dir @("list")).Out
    $acc.Value += (Run-Guard $exe $dir @("status", "f.txt")).Out
    $acc.Value += (Run-Guard $exe $dir @("pin", "1", "v1")).Out
    $acc.Value += (Run-Guard $exe $dir @("rollback", "f.txt", "1")).Out
    $acc.Value += (Run-Guard $exe $dir @("show", "1")).Out
    $acc.Value += (Run-Guard $exe $dir @("stats")).Out
}
$p5StdSame = (($outOld -join "") -eq ($outNew -join ""))
$p5GuardSame = ((Get-GuardSnapshot $dOld) -eq (Get-GuardSnapshot $dNew))
Write-Output ("stdoutSame=$p5StdSame guardByteIdentical=$p5GuardSame")
Record-Result "P5" ($p5StdSame -and $p5GuardSame) "stdout and .guard files byte-for-byte identical to main_before_perms"

# P6: static diff check against tests/main_before_perms.cpp
Write-Output "=== P6 ==="
$beforeLines = Get-Content (Join-Path $RootDir "tests\main_before_perms.cpp")
$afterLines = Get-Content (Join-Path $RootDir "main.cpp")
$diff = Compare-Object -ReferenceObject $beforeLines -DifferenceObject $afterLines
$removed = @($diff | Where-Object { $_.SideIndicator -eq "<=" })
$added = @($diff | Where-Object { $_.SideIndicator -eq "=>" } | ForEach-Object { $_.InputObject })
$hasFunc = ($added -join "`n") -match 'bool copyPermissionsFromExistingFile'
$hasCall = ($added -join "`n") -match 'copyPermissionsFromExistingFile\(targetPath, tmpPath\)'
$hasWarn = ($added -join "`n") -match "Warning: could not preserve the permissions of"
$hasComment = ($added[0] -match '^\s*//')
Write-Output ("removed=$($removed.Count) added=$($added.Count) hasFunc=$hasFunc hasCall=$hasCall hasWarn=$hasWarn hasComment=$hasComment")
Record-Result "P6" ($removed.Count -eq 0 -and $added.Count -eq 19 -and $hasFunc -and $hasCall -and $hasWarn -and $hasComment) "diff contains only the new function, Arabic comment, call site, and warning (+19/-0 lines)"

Write-Output "=== SUMMARY ==="
Write-Output "Passed: $TotalPass | Failed: $TotalFail"
if ($TotalFail -gt 0) { exit 1 } else { exit 0 }
