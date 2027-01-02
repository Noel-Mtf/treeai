package hu.treeai.android.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier

/**
 * A TreeAI Android gyökér-felülete: a főképernyő (chat), és fölötte a teljes képernyős panelek.
 * A rendszer vissza-gombja előbb a panelt zárja be (vagy az ügynök-szerkesztőből lép vissza),
 * és csak ha nincs nyitva panel, akkor lép ki az appból.
 */
@Composable
fun TreeAIApp() {
    TreeAITheme {
        BackHandler(enabled = UiState.panel != null || UiState.editingAgentId != null) {
            if (UiState.editingAgentId != null) {
                UiState.editingAgentId = null
                UiState.openPanel("agents")
            } else UiState.closePanel()
        }
        LinkChooserHost()
        Surface(Modifier.fillMaxSize(), color = Pal.bg) {
            when (UiState.panel) {
                null -> HomeScreen()
                "live" -> LiveScreen()
                "hub" -> HubPanel()
                "history" -> HistoryPanel()
                "search" -> SearchPanel()
                "agents" -> AgentsPanel()
                "agentEdit" -> AgentEditPanel()
                "knowledge" -> KnowledgePanel()
                "team" -> TeamPanel()
                "fk" -> FkPanel()
                "files" -> FilesPanel()
                "opened" -> OpenedListPanel()
                "opener" -> OpenerPanel()
                "tasks" -> TasksPanel()
                "schedule" -> SchedulePanel()
                "automation" -> AutomationPanel()
                "channels" -> ChannelsPanel()
                "stats" -> StatsPanel()
                "prompts" -> PromptsPanel()
                "mcp" -> McpPanel()
                "shop" -> ShopPanel()
                "shopProfile" -> ShopProfilePanel()
                "watchers" -> WatchersPanel()
                "notes" -> NotesPanel()
                "noteEdit" -> NoteEditPanel()
                "paint" -> PaintPanel(UiState.panelArg)
                "editor" -> EditorPanel()
                "browser" -> BrowserPanel()
                "account" -> AccountPanel()
                "pages" -> PagesPanel()
                "games" -> GamesPanel()
                "treed" -> TreedPanel()
                "apps" -> AppsPanel()
                "groups" -> GroupPanel()
                "docs" -> DocsPanel()
                "slides" -> SlidesPanel()
                "slideremote" -> SlideRemotePanel()
                "collab" -> CollabPanel()
                "pdftools" -> PdfToolsPanel()
                "ai" -> SettingsPanel(onlyAi = true)
                "settings" -> SettingsPanel(onlyAi = false)
                "remote" -> RemotePanel()
                "remoteHost" -> RemoteHostPanel()
                "rcontrol" -> RemoteControlPanel()
                "convs" -> RemoteConvsPanel()
                "rchat" -> RemoteChatPanel()
                "rfiles" -> RemoteFilesPanel()
                "rnotes" -> RemoteNotesPanel()
                "ractions" -> RemoteActionsPanel()
                else -> HubPanel()
            }
        }
    }
}
