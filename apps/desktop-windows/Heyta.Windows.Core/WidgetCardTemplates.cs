using System.Text.Json;

namespace Heyta.Windows.Host;

public static class CardTemplates
{
    private const string Schema = "http://adaptivecards.io/schemas/adaptive-card.json";

    public static string Template(string definitionId) => definitionId switch
    {
        "today" => TodayTemplate,
        "quadrant" => QuadrantTemplate,
        "habits" => HabitsTemplate,
        "focus" => FocusTemplate,
        _ => TodayTemplate,
    };

    public static string Data(string definitionId, string size = "Medium")
    {
        try
        {
            var envelopeJson = WindowsWidgetStore.ReadSnapshot();
            if (envelopeJson is null) return Placeholder(definitionId);
            using var envelope = JsonDocument.Parse(envelopeJson);
            var root = envelope.RootElement;
            if (DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() >= root.GetProperty("validUntil").GetInt64())
                return Placeholder(definitionId, stale: true);
            var plaintext = WindowsWidgetStore.OpenEnvelope(root, WindowsWidgetStore.GetExistingKey());
            using var payload = JsonDocument.Parse(plaintext);
            return FromPayload(definitionId, payload.RootElement, WindowsWidgetStore.ReadWidgetLocale(), size);
        }
        catch
        {
            return Placeholder(definitionId);
        }
    }

    public static string FromPayload(string definitionId, JsonElement payload, string locale, string size = "Medium")
    {
        var strings = new WindowsWidgetStrings(locale);
        var rowLimit = size switch { "Small" => 2, "Large" => 5, _ => 3 };
        return definitionId switch
        {
            "today" => BuildToday(payload, strings, rowLimit),
            "quadrant" => BuildQuadrant(payload, strings, size == "Large" ? 2 : 1),
            "habits" => BuildHabits(payload, strings, rowLimit, size == "Small"),
            "focus" => BuildFocus(payload, strings),
            _ => Placeholder(definitionId),
        };
    }

    private static string BuildToday(JsonElement payload, WindowsWidgetStrings strings, int limit)
    {
        var tasks = payload.GetProperty("today").EnumerateArray().ToArray();
        var rows = tasks.Take(limit).Select(task => TaskRow(task, strings)).ToArray();
        var done = tasks.Count(task => task.GetProperty("isDone").GetBoolean());
        return ListData("today", strings, rows, done, tasks.Length);
    }

    private static string BuildHabits(JsonElement payload, WindowsWidgetStrings strings, int limit, bool compact)
    {
        var habits = payload.TryGetProperty("habits", out var raw) ? raw.EnumerateArray().ToArray() : [];
        static bool Done(JsonElement habit) => habit.TryGetProperty("doneToday", out var done) && done.GetBoolean();
        var rows = habits.Take(limit).Select(habit =>
        {
            var streak = habit.TryGetProperty("streak", out var value) ? value.GetInt32() : 0;
            var done = Done(habit);
            var streakLabel = streak > 0 ? strings.Text(streak == 1 ? "web.habits.streak.currentOne" : "web.habits.streak.current", ("count", streak)) : "";
            return new
            {
                title = habit.GetProperty("title").GetString(), done,
                doneLabel = done ? strings.Text("widget.habits.doneToday") : "",
                streakLabel, showStreak = !compact && !done && streak > 0,
            };
        }).ToArray();
        return ListData("habits", strings, rows, habits.Count(Done), habits.Length);
    }

    private static string ListData(string kind, WindowsWidgetStrings strings, object[] rows, int done, int total)
    {
        var hidden = total - rows.Length;
        return JsonSerializer.Serialize(new
        {
            kind, titleText = strings.Text($"widget.{kind}.title"), showPlaceholder = false, placeholderText = "",
            countText = total == 0 ? "" : $"{done} / {total}", isEmpty = total == 0,
            emptyText = strings.Text($"widget.{kind}.empty"), previewRows = rows,
            showOverflow = hidden > 0, overflowText = hidden > 0 ? strings.Text("widget.preview.more", ("count", hidden)) : "",
        });
    }

    private static string BuildQuadrant(JsonElement payload, WindowsWidgetStrings strings, int limit)
    {
        var slots = Enumerable.Range(1, 4).Select(slot =>
        {
            var tasks = payload.TryGetProperty("quadrant", out var quadrant) && quadrant.TryGetProperty(slot.ToString(), out var raw)
                ? raw.EnumerateArray().ToArray() : [];
            return new
            {
                label = strings.Text($"web.quadrant.q{slot}"), count = tasks.Length.ToString(),
                isEmpty = tasks.Length == 0, hint = strings.Text($"widget.quadrant.hint{slot}"),
                previewRows = tasks.Take(limit).Select(task => TaskRow(task, strings)).ToArray(),
            };
        }).ToArray();
        return JsonSerializer.Serialize(new
        {
            kind = "quadrant", showPlaceholder = false, placeholderText = "",
            titleText = strings.Text("widget.quadrant.title"), slots,
        });
    }

    private static string BuildFocus(JsonElement payload, WindowsWidgetStrings strings)
    {
        var isActive = payload.TryGetProperty("focus", out var focus) && focus.TryGetProperty("active", out var active) && active.GetBoolean();
        var title = isActive && focus.TryGetProperty("sessionTitle", out var session) ? session.GetString() : null;
        var seconds = isActive && focus.TryGetProperty("targetSeconds", out var target) ? target.GetInt32() : 0;
        var duration = strings.Text("widget.focus.minutes", ("minutes", Math.Ceiling(seconds / 60d)));
        return JsonSerializer.Serialize(new
        {
            kind = "focus", showPlaceholder = false, placeholderText = "", titleText = strings.Text("widget.focus.title"),
            state = isActive ? "active" : "idle", idleText = strings.Text("widget.focus.idle"),
            sessionTitle = isActive && string.IsNullOrWhiteSpace(title) ? strings.Text("widget.card.desc.focus") : title ?? "",
            hasTarget = seconds > 0, targetLabel = seconds > 0 ? strings.Text("widget.focus.target", ("duration", duration)) : "",
        });
    }

    private static object TaskRow(JsonElement task, WindowsWidgetStrings strings)
    {
        var done = task.GetProperty("isDone").GetBoolean();
        var title = task.GetProperty("title").GetString() ?? "";
        return new
        {
            id = task.GetProperty("id").GetString(), title, done, statusText = done ? "✓" : "○", style = done ? "Good" : "Accent",
            actionText = strings.Text(done ? "widget.task.reopenAction" : "widget.task.completeAction", ("title", title)), targetIsDone = !done,
        };
    }

    private static string Placeholder(string definitionId, bool stale = false)
    {
        var strings = new WindowsWidgetStrings(WindowsWidgetStore.ReadWidgetLocale());
        var kind = definitionId is "quadrant" or "habits" or "focus" ? definitionId : "today";
        return JsonSerializer.Serialize(new
        {
            kind, titleText = strings.Text($"widget.{kind}.title"), countText = "",
            state = stale ? "stale" : "placeholder", showPlaceholder = true,
            placeholderText = strings.Text(stale ? "widget.focus.stale" : "widget.placeholder.openApp"),
        });
    }

    // The board owns contrast and font scaling. Only the number of rows changes on resize.
    private static object Text(string text, int maxLines = 1, string size = "Default", string weight = "Default",
        string color = "Default", object? subtle = null, object? visible = null, string spacing = "Small") =>
        new { type = "TextBlock", text, wrap = true, maxLines, size, weight, color, isSubtle = subtle ?? false, isVisible = visible ?? true, spacing };

    private static object Column(string width, object item) => new { type = "Column", width, items = new[] { item } };

    private static object Pair(object left, object right) => new
    {
        type = "ColumnSet", spacing = "None", columns = new[] { Column("stretch", left), Column("auto", right) },
    };

    private static object Rows(params object[] items) => new Dictionary<string, object>
    {
        ["type"] = "Container", ["$data"] = "${previewRows}", ["spacing"] = "Small", ["items"] = items,
    };

    private static object TaskRows() => Rows(new
    {
        type = "ColumnSet",
        selectAction = new
        {
            type = "Action.Execute", verb = "toggle", title = "${actionText}",
            data = new { taskId = "${id}", targetIsDone = "${targetIsDone}" },
        },
        columns = new[]
        {
            Column("auto", Text("${statusText}", color: "${style}")),
            Column("stretch", Text("${title}", subtle: "${done}")),
        },
    });

    private static object Quadrant(int index) => new Dictionary<string, object>
    {
        ["type"] = "Column", ["width"] = "stretch", ["$data"] = "${slots[" + index + "]}",
        ["items"] = new[]
        {
            Pair(Text("${label}", 2, "Small", "Bolder"), Text("${count}", size: "Small", color: "Accent")),
            Text("${hint}", size: "Small", subtle: true, visible: "${isEmpty}"),
            TaskRows(),
        },
    };

    private static string Card(bool progress, params object[] items)
    {
        var title = Text("${titleText}", size: "Medium", weight: "Bolder");
        var header = progress ? Pair(title, Text("${countText}", size: "Small", subtle: true)) : title;
        // Do not evaluate any task or slot bindings while the snapshot is unavailable.
        var content = new Dictionary<string, object>
        {
            ["type"] = "Container", ["$when"] = "${!showPlaceholder}", ["isVisible"] = "${!showPlaceholder}",
            ["spacing"] = "Small", ["items"] = items,
        };
        return JsonSerializer.Serialize(new Dictionary<string, object>
        {
            ["$schema"] = Schema, ["type"] = "AdaptiveCard", ["version"] = "1.5",
            ["body"] = new[] { header, Text("${placeholderText}", 3, subtle: true, visible: "${showPlaceholder}"), content },
        });
    }

    private static string ListTemplate(object rows) => Card(true,
        Text("${emptyText}", 2, subtle: true, visible: "${isEmpty}"), rows,
        Text("${overflowText}", size: "Small", subtle: true, visible: "${showOverflow}"));

    private static readonly string TodayTemplate = ListTemplate(TaskRows());
    private static readonly string HabitsTemplate = ListTemplate(Rows(
        Pair(Text("${title}"), new
        {
            type = "Container",
            items = new[]
            {
                Text("${doneLabel}", size: "Small", color: "Good", visible: "${done}"),
                Text("${streakLabel}", size: "Small", subtle: true, visible: "${showStreak}", spacing: "None"),
            },
        })));
    private static readonly string QuadrantTemplate = Card(false,
        new { type = "ColumnSet", spacing = "Small", columns = new[] { Quadrant(0), Quadrant(1) } },
        new { type = "ColumnSet", spacing = "Small", separator = true, columns = new[] { Quadrant(2), Quadrant(3) } });
    private static readonly string FocusTemplate = Card(false,
        Text("${idleText}", 2, subtle: true, visible: "${state == 'idle'}"),
        Text("${sessionTitle}", 2, weight: "Bolder", visible: "${state == 'active'}"),
        Text("${targetLabel}", size: "Medium", color: "Accent", visible: "${hasTarget}"));
}
