using System.Diagnostics;
using System.Globalization;
using System.Text.Json;
using Heyta.Windows.Host;

if (args.Length == 2 && args[0] == "--read-locale")
{
    WindowsWidgetStore.ConfigureStateDirectory(args[1]);
    Console.WriteLine(WindowsWidgetStore.ReadWidgetLocale());
    return;
}

var family = "heyta-widget-locale-smoke-" + Guid.NewGuid().ToString("N");
WindowsWidgetStore.ConfigureStateDirectory(family);
var stateDirectory = WindowsWidgetStore.StateDirectoryPath;
var originalCulture = CultureInfo.CurrentUICulture;
var checks = 0;
void Check(bool passes, string description)
{
    if (!passes) throw new InvalidOperationException(description);
    checks++;
    Console.WriteLine("PASS " + description);
}

static IEnumerable<JsonElement> Elements(JsonElement node, string type)
{
    if (node.ValueKind == JsonValueKind.Array)
    {
        foreach (var item in node.EnumerateArray())
            foreach (var match in Elements(item, type)) yield return match;
    }
    if (node.ValueKind != JsonValueKind.Object) yield break;
    if (node.TryGetProperty("type", out var kind) && kind.GetString() == type) yield return node;
    foreach (var property in node.EnumerateObject())
        foreach (var match in Elements(property.Value, type)) yield return match;
}

try
{
    CultureInfo.CurrentUICulture = CultureInfo.GetCultureInfo("en-US");
    Check(WindowsWidgetStore.ReadWidgetLocale() == "en", "missing preference uses supported English system language");
    CultureInfo.CurrentUICulture = CultureInfo.GetCultureInfo("zh-HK");
    Check(WindowsWidgetStore.ReadWidgetLocale() == "zh-CN", "missing preference maps system Chinese to supported Chinese locale");
    Check(WindowsWidgetStore.SetWidgetLocale("en"), "application English preference is accepted");
    Check(WindowsWidgetStore.ReadWidgetLocale() == "en", "application language overrides Chinese system language");
    Check(!WindowsWidgetStore.SetWidgetLocale("fr"), "unsupported locale is rejected");
    Check(WindowsWidgetStore.ReadWidgetLocale() == "en", "unsupported locale cannot overwrite saved preference");
    Check(File.ReadAllText(Path.Combine(stateDirectory, WindowsWidgetStore.LocaleFileName)) == "en", "device preference contains only locale, no snapshot or account data");
    Check(WindowsWidgetStore.SetWidgetLocale("zh-CN"), "switch to Chinese persists");
    using (var child = Process.Start(new ProcessStartInfo(Environment.ProcessPath!)
    {
        ArgumentList = { "--read-locale", family }, RedirectStandardOutput = true,
    }) ?? throw new InvalidOperationException("cannot start independent provider preference probe"))
    {
        var output = child.StandardOutput.ReadToEnd();
        Check(child.WaitForExit(20000) && child.ExitCode == 0 && output.Trim() == "zh-CN", "independently woken process reads last application language");
    }
    WindowsWidgetStore.ClearWidgetState();
    Check(WindowsWidgetStore.ReadWidgetLocale() == "zh-CN", "clearing sensitive widget data preserves non-sensitive device language");

    using var payload = JsonDocument.Parse("""
      {"today":[{"id":"t1","title":"Task","isDone":true}],
       "quadrant":{"1":[{"id":"t1","title":"Task","isDone":false}]},
       "habits":[{"id":"h1","title":"Habit","doneToday":true,"streak":1},{"id":"h2","title":"Habit two","doneToday":false,"streak":2}],
       "focus":{"active":true,"sessionTitle":"Task","targetSeconds":1500}}
      """);
    foreach (var locale in new[] { "zh-CN", "en" })
    {
        WindowsWidgetStore.SetWidgetLocale(locale);
        var strings = new WindowsWidgetStrings(locale);
        foreach (var kind in new[] { "today", "quadrant", "habits", "focus" })
        {
            using var card = JsonDocument.Parse(CardTemplates.FromPayload(kind, payload.RootElement, locale));
            Check(card.RootElement.GetProperty("titleText").GetString() == strings.Text($"widget.{kind}.title"), locale + " " + kind + " non-empty card title is localized");
            using var placeholder = JsonDocument.Parse(CardTemplates.Data(kind));
            Check(placeholder.RootElement.GetProperty("placeholderText").GetString() == strings.Text("widget.placeholder.openApp"), locale + " " + kind + " independent provider placeholder is localized");
        }
        using var today = JsonDocument.Parse(CardTemplates.FromPayload("today", payload.RootElement, locale));
        Check(today.RootElement.GetProperty("previewRows")[0].GetProperty("actionText").GetString() == strings.Text("widget.task.reopenAction", ("title", "Task")), locale + " task accessibility action uses shared i18n");
        using var habits = JsonDocument.Parse(CardTemplates.FromPayload("habits", payload.RootElement, locale));
        Check(habits.RootElement.GetProperty("previewRows")[0].GetProperty("streakLabel").GetString() == strings.Text("web.habits.streak.currentOne", ("count", 1)), locale + " streak singular uses shared i18n");
        Check(habits.RootElement.GetProperty("previewRows")[1].GetProperty("streakLabel").GetString() == strings.Text("web.habits.streak.current", ("count", 2)), locale + " streak plural uses shared i18n");
        using var focus = JsonDocument.Parse(CardTemplates.FromPayload("focus", payload.RootElement, locale));
        Check(focus.RootElement.GetProperty("targetLabel").GetString() == strings.Text("widget.focus.target", ("duration", strings.Text("widget.focus.minutes", ("minutes", 25)))), locale + " focus duration interpolation uses shared i18n");
    }
    foreach (var kind in new[] { "today", "quadrant", "habits", "focus" })
    {
        using var template = JsonDocument.Parse(CardTemplates.Template(kind));
        var root = template.RootElement;
        var blocks = Elements(root, "TextBlock").ToArray();
        Check(blocks.Length > 0 && blocks.All(b => b.TryGetProperty("maxLines", out var lines)
            && lines.GetInt32() is >= 1 and <= 3), kind + " text has a line budget");
        Check(blocks.Any(b => b.GetProperty("text").GetString() == "${placeholderText}"
            && b.GetProperty("isVisible").GetString() == "${showPlaceholder}")
            && Elements(root, "Container").Any(c => c.TryGetProperty("$when", out var when)
                && when.GetString() == "${!showPlaceholder}"), kind + " gates unavailable content before binding");
        if (kind == "quadrant")
        {
            var slots = Elements(root, "ColumnSet")
                .Select(set => set.GetProperty("columns").EnumerateArray().ToArray())
                .Where(row => row.Length == 2 && row.All(col => col.TryGetProperty("$data", out _))).ToArray();
            Check(slots.Length == 2 && slots.SelectMany(row => row).Select(col => col.GetProperty("$data").GetString())
                .SequenceEqual(new[] { "${slots[0]}", "${slots[1]}", "${slots[2]}", "${slots[3]}" }),
                "quadrants form two rows of two distinct cells");
        }
        var actions = Elements(root, "Action.Execute").ToArray();
        Check(actions.Length == (kind == "today" ? 1 : kind == "quadrant" ? 4 : 0)
            && actions.All(action => action.GetProperty("verb").GetString() == "toggle"
                && action.GetProperty("data").GetProperty("taskId").GetString() == "${id}"
                && action.GetProperty("data").GetProperty("targetIsDone").GetString() == "${targetIsDone}"),
            kind + " offers actions only on task rows with explicit targets");
    }

    var longTitle = string.Concat(Enumerable.Repeat("复盘 Budget & planning ", 20));
    var tasks = Enumerable.Range(0, 8).Select(i => new { id = $"t{i}", title = longTitle, isDone = i == 7 }).ToArray();
    var crowded = JsonSerializer.SerializeToElement(new
    {
        today = tasks, quadrant = new Dictionary<string, object> { ["1"] = tasks },
        habits = tasks.Select(t => new { t.id, t.title, doneToday = t.isDone, streak = 128 }),
        focus = new { active = true, sessionTitle = longTitle, targetSeconds = 1500 },
    });
    var empty = JsonSerializer.SerializeToElement(new { today = Array.Empty<object>() });
    foreach (var locale in new[] { "zh-CN", "en" })
    {
        var strings = new WindowsWidgetStrings(locale);
        foreach (var kind in new[] { "today", "habits" })
        {
            using var blank = JsonDocument.Parse(CardTemplates.FromPayload(kind, empty, locale));
            Check(!blank.RootElement.GetProperty("showPlaceholder").GetBoolean() && blank.RootElement.GetProperty("isEmpty").GetBoolean()
                && blank.RootElement.GetProperty("emptyText").GetString() == strings.Text($"widget.{kind}.empty"),
                locale + " " + kind + " distinguishes empty content from missing data");
            foreach (var (size, limit) in new[] { ("Small", 2), ("Medium", 3) })
            {
                using var data = JsonDocument.Parse(CardTemplates.FromPayload(kind, crowded, locale, size));
                var list = data.RootElement;
                var rows = list.GetProperty("previewRows");
                Check(rows.GetArrayLength() == limit && rows[0].GetProperty("title").GetString() == longTitle
                    && list.GetProperty("countText").GetString() == "1 / 8"
                    && list.GetProperty("overflowText").GetString() == strings.Text("widget.preview.more", ("count", 8 - limit)),
                    $"{locale} {kind} {size} preserves full progress and bounds preview rows");
                if (kind == "today")
                    Check(rows[0].GetProperty("id").GetString() == "t0" && rows[0].GetProperty("targetIsDone").GetBoolean(),
                        $"{locale} {size} long task remains actionable");
            }
        }
        foreach (var (size, limit) in new[] { ("Medium", 1), ("Large", 2) })
        {
            using var data = JsonDocument.Parse(CardTemplates.FromPayload("quadrant", crowded, locale, size));
            var slots = data.RootElement.GetProperty("slots");
            Check(slots.GetArrayLength() == 4 && slots[0].GetProperty("count").GetString() == "8"
                && slots[0].GetProperty("previewRows").GetArrayLength() == limit && slots[3].GetProperty("isEmpty").GetBoolean()
                && slots[3].GetProperty("hint").GetString() == strings.Text("widget.quadrant.hint4"),
                $"{locale} {size} distinguishes quadrant totals, previews and empty cells");
        }
        using var idle = JsonDocument.Parse(CardTemplates.FromPayload("focus", empty, locale, "Small"));
        using var active = JsonDocument.Parse(CardTemplates.FromPayload("focus", crowded, locale, "Medium"));
        Check(idle.RootElement.GetProperty("state").GetString() == "idle" && !idle.RootElement.GetProperty("hasTarget").GetBoolean()
            && active.RootElement.GetProperty("sessionTitle").GetString() == longTitle && active.RootElement.GetProperty("hasTarget").GetBoolean(),
            locale + " focus distinguishes idle from active without a frozen countdown");
    }
    File.WriteAllText(Path.Combine(stateDirectory, "snapshot.json"), """{"validUntil":0}""");
    foreach (var kind in new[] { "today", "quadrant", "habits", "focus" })
    {
        using var stale = JsonDocument.Parse(CardTemplates.Data(kind));
        Check(stale.RootElement.GetProperty("showPlaceholder").GetBoolean() &&
            stale.RootElement.GetProperty("placeholderText").GetString() == new WindowsWidgetStrings("en").Text("widget.focus.stale"),
            kind + " expired data shows an explicit refresh message");
    }
    File.WriteAllText(Path.Combine(stateDirectory, WindowsWidgetStore.LocaleFileName), "malformed");
    Check(WindowsWidgetStore.ReadWidgetLocale() == "zh-CN", "malformed device preference falls back to supported system language");
    if (OperatingSystem.IsWindows())
    {
        // Use the real per-user DPAPI and the atomic rename path, with synthetic data only.
        var expiry = DateTimeOffset.UtcNow.AddHours(1).ToUnixTimeMilliseconds();
        var envelope = WindowsWidgetStore.SealWidgetSnapshot(
            """{"today":[{"id":"probe","title":"Widget test","isDone":false}]}""", "2026-12-17", expiry);
        WindowsWidgetStore.SetWidgetSnapshot(envelope);
        using var card = JsonDocument.Parse(CardTemplates.Data("today"));
        Check(card.RootElement.GetProperty("countText").GetString() == "0 / 1", "decrypt the current task");
        var wake = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        using var watcher = WindowsWidgetStore.WatchPendingIntents(() => wake.TrySetResult());
        WindowsWidgetStore.MergeIntent("probe", true);
        Check(wake.Task.Wait(TimeSpan.FromSeconds(5)), "a provider click wakes the running shell");
        var firstClick = WindowsWidgetStore.DrainIntentQueue()!;
        Check(firstClick == WindowsWidgetStore.DrainIntentQueue(), "read preserves unacknowledged clicks");
        WindowsWidgetStore.MergeIntent("probe", false);
        Check(WindowsWidgetStore.AckIntentQueue(firstClick) == 0, "a stale receipt cannot erase the newer click");
        Check(WindowsWidgetStore.AckIntentQueue(WindowsWidgetStore.DrainIntentQueue()!) == 1, "acknowledge the latest click once");
    }
    Console.WriteLine($"WIDGET_LOCALE_SMOKE=OK {checks}/{checks}");
}
finally
{
    CultureInfo.CurrentUICulture = originalCulture;
    Directory.Delete(stateDirectory, recursive: true);
}
