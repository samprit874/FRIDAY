Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$h = 6227398
try {
    $elem = [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]$h)
    if ($elem) {
        Write-Host "Element Name: '$($elem.Current.Name)' Class: '$($elem.Current.ClassName)'"
        $buttons = $elem.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
        Write-Host "Total UIA Descendants: $($buttons.Count)"
        foreach ($b in $buttons) {
            $n = $b.Current.Name
            $t = $b.Current.ControlType.ProgrammaticName
            if ($n -and $n.Trim().Length -gt 0) {
                Write-Host "  [$t] '$n'"
            }
        }
    } else {
        Write-Host "FromHandle returned null."
    }
} catch {
    Write-Host "Exception: $($_.Exception.Message)"
}
