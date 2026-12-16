using System.Collections.Concurrent;
using System.Text.Json;
using Heyta.Windows.Host;
using Microsoft.Windows.Widgets.Providers;

namespace Heyta.WidgetProvider;

internal sealed record RunningWidget(string DefinitionId, string Size);

/// <summary>
/// The real Windows Widgets Board provider. It only reads the encrypted
/// snapshot and writes intent records; task mutations remain in app-host.
/// </summary>
internal sealed class HeytaWidgetProvider : IWidgetProvider
{
    private static readonly ConcurrentDictionary<string, RunningWidget> Running = new(StringComparer.Ordinal);
    private static readonly ManualResetEvent Empty = new(false);
    private static FileSystemWatcher? StateWatcher;

    static HeytaWidgetProvider()
    {
        // Refresh the Board when the app publishes a new snapshot or clears
        // it. In particular, deleting snapshot.json must replace cached task
        // text with the provider placeholder instead of leaving stale text in
        // an already-open Board card.
        try
        {
            StateWatcher = new FileSystemWatcher(WindowsWidgetStore.StateDirectoryPath)
            {
                NotifyFilter = NotifyFilters.FileName | NotifyFilters.LastWrite | NotifyFilters.Size,
                EnableRaisingEvents = true,
            };
            StateWatcher.Changed += (_, e) => RefreshChangedFile(e.Name);
            StateWatcher.Created += (_, e) => RefreshChangedFile(e.Name);
            StateWatcher.Deleted += (_, e) => RefreshChangedFile(e.Name);
            StateWatcher.Renamed += (_, e) => { RefreshChangedFile(e.OldName); RefreshChangedFile(e.Name); };
        }
        catch
        {
            // A provider can still serve the last request if the watcher is
            // unavailable; the normal lifecycle callbacks remain authoritative.
        }
        try
        {
            foreach (var info in WidgetManager.GetDefault().GetWidgetInfos())
            {
                var context = info.WidgetContext;
                Running.TryAdd(context.Id, Describe(context));
            }
        }
        catch
        {
            // A provider can be created while Widgets Board is still starting.
            // The first CreateWidget call will establish the running set.
        }
    }

    public static void WaitUntilEmpty() => Empty.WaitOne();

    // WinRT contexts are valid only for the duration of the callback.
    private static RunningWidget Describe(WidgetContext context)
        => new(context.DefinitionId, context.Size.ToString());

    private static void Show(WidgetContext context)
    {
        Running[context.Id] = Describe(context);
        Empty.Reset();
        Update(context.Id);
    }

    public void CreateWidget(WidgetContext widgetContext) => Show(widgetContext);

    public void DeleteWidget(string widgetId, string customState)
    {
        Running.TryRemove(widgetId, out _);
        if (Running.IsEmpty) Empty.Set();
    }

    public void Activate(WidgetContext widgetContext) => Show(widgetContext);

    public void Deactivate(string widgetId) { }

    public void OnWidgetContextChanged(WidgetContextChangedArgs contextChangedArgs)
        => Show(contextChangedArgs.WidgetContext);

    public void OnActionInvoked(WidgetActionInvokedArgs actionInvokedArgs)
    {
        if (!string.Equals(actionInvokedArgs.Verb, "toggle", StringComparison.Ordinal)) return;

        var data = actionInvokedArgs.Data?.ToString();
        if (string.IsNullOrWhiteSpace(data)) return;
        try
        {
            using var document = JsonDocument.Parse(data);
            var root = document.RootElement;
            if (root.ValueKind != JsonValueKind.Object ||
                !root.TryGetProperty("taskId", out var id) || id.ValueKind != JsonValueKind.String ||
                !root.TryGetProperty("targetIsDone", out var target) ||
                target.ValueKind is not (JsonValueKind.True or JsonValueKind.False)) return;
            var taskId = id.GetString();
            if (!string.IsNullOrWhiteSpace(taskId))
                WindowsWidgetStore.MergeIntent(taskId, target.GetBoolean());
        }
        catch (Exception error) when (error is JsonException or IOException or InvalidDataException or InvalidOperationException or UnauthorizedAccessException or TimeoutException)
        {
            // An invalid or unavailable queue cannot mutate the task store.
        }
        Update(actionInvokedArgs.WidgetContext.Id);
    }

    private static void Update(string widgetId)
    {
        if (!Running.TryGetValue(widgetId, out var widget)) return;
        var options = new WidgetUpdateRequestOptions(widgetId)
        {
            Template = CardTemplates.Template(widget.DefinitionId),
            Data = CardTemplates.Data(widget.DefinitionId, widget.Size),
            CustomState = string.Empty,
        };
        try { WidgetManager.GetDefault().UpdateWidget(options); } catch { /* host may be closing */ }
    }

    private static void RefreshAll()
    {
        foreach (var widget in Running.Keys) Update(widget);
    }

    private static void RefreshChangedFile(string? name)
    {
        if (name is "snapshot.json" or WindowsWidgetStore.LocaleFileName) RefreshAll();
    }
}
