/** Discovery metadata only: presence is neither authorization nor live integration evidence. */
export type ConnectorCategory = 'office' | 'development' | 'work' | 'communication' | 'creative' | 'business';
export type ConnectorSetupKind = 'remote' | 'registered-oauth' | 'approved-client' | 'instance' | 'api-adapter' | 'signed-package' | 'blender';
export type ConnectorPreset = Readonly<{ id:string; name:string; category:ConnectorCategory; setup:ConnectorSetupKind; documentation:string; url?:string; registryKey?:string }>;
export const CONNECTOR_CATEGORIES = ['office','development','work','communication','creative','business'] as const;
export const CONNECTOR_CATALOG: readonly ConnectorPreset[] = Object.freeze([
  {
    "id": "google-drive",
    "name": "Google Drive",
    "category": "office",
    "setup": "registered-oauth",
    "documentation": "https://developers.google.com/workspace/guides/configure-mcp-servers/",
    "url": "https://drivemcp.googleapis.com/mcp/v1"
  },
  {
    "id": "gmail",
    "name": "Gmail",
    "category": "office",
    "setup": "registered-oauth",
    "documentation": "https://developers.google.com/workspace/guides/configure-mcp-servers/",
    "url": "https://gmailmcp.googleapis.com/mcp/v1"
  },
  {
    "id": "google-calendar",
    "name": "Google Calendar",
    "category": "office",
    "setup": "registered-oauth",
    "documentation": "https://developers.google.com/workspace/guides/configure-mcp-servers/",
    "url": "https://calendarmcp.googleapis.com/mcp/v1"
  },
  {
    "id": "google-contacts",
    "name": "Google Contacts",
    "category": "office",
    "setup": "registered-oauth",
    "documentation": "https://developers.google.com/workspace/guides/configure-mcp-servers/",
    "url": "https://people.googleapis.com/mcp/v1"
  },
  {
    "id": "outlook",
    "name": "Microsoft Outlook",
    "category": "office",
    "setup": "api-adapter",
    "documentation": "https://learn.microsoft.com/en-us/microsoft-agent-365/tooling-servers-overview"
  },
  {
    "id": "onedrive",
    "name": "OneDrive",
    "category": "office",
    "setup": "api-adapter",
    "documentation": "https://learn.microsoft.com/en-us/microsoft-agent-365/tooling-servers-overview"
  },
  {
    "id": "sharepoint",
    "name": "SharePoint",
    "category": "office",
    "setup": "api-adapter",
    "documentation": "https://learn.microsoft.com/en-us/microsoft-agent-365/tooling-servers-overview"
  },
  {
    "id": "dropbox",
    "name": "Dropbox",
    "category": "office",
    "setup": "api-adapter",
    "documentation": "https://www.dropbox.com/developers"
  },
  {
    "id": "box",
    "name": "Box",
    "category": "office",
    "setup": "registered-oauth",
    "documentation": "https://support.box.com/hc/en-us/articles/43847256139923-Managing-Box-MCP-Servers",
    "url": "https://mcp.box.com"
  },
  {
    "id": "google-sheets",
    "name": "Google Sheets",
    "category": "office",
    "setup": "registered-oauth",
    "documentation": "https://developers.google.com/workspace/guides/configure-mcp-servers/",
    "url": "https://sheetsmcp.googleapis.com/mcp/v1"
  },
  {
    "id": "github",
    "name": "GitHub",
    "category": "development",
    "setup": "remote",
    "documentation": "https://docs.github.com/en/copilot/how-tos/provide-context/use-mcp-in-your-ide/set-up-the-github-mcp-server",
    "url": "https://api.githubcopilot.com/mcp/"
  },
  {
    "id": "gitlab",
    "name": "GitLab",
    "category": "development",
    "setup": "remote",
    "documentation": "https://docs.gitlab.com/user/model_context_protocol/mcp_server/",
    "url": "https://gitlab.com/api/v4/mcp"
  },
  {
    "id": "supabase",
    "name": "Supabase",
    "category": "development",
    "setup": "remote",
        "documentation": "https://supabase.com/docs/guides/ai-tools/mcp",
    "url": "https://mcp.supabase.com/mcp?read_only=true"
  },
  {
    "id": "firebase",
    "name": "Firebase",
    "category": "development",
    "setup": "signed-package",
    "documentation": "https://firebase.google.com/docs/ai-assistance/mcp-server"
  },
  {
    "id": "vercel",
    "name": "Vercel",
    "category": "development",
    "setup": "remote",
    "documentation": "https://vercel.com/docs/agent-resources/vercel-mcp",
    "url": "https://mcp.vercel.com"
  },
  {
    "id": "cloudflare",
    "name": "Cloudflare",
    "category": "development",
    "setup": "remote",
    "documentation": "https://developers.cloudflare.com/agents/model-context-protocol/cloudflare/servers-for-cloudflare/",
    "url": "https://mcp.cloudflare.com/mcp"
  },
  {
    "id": "docker",
    "name": "Docker",
    "category": "development",
    "setup": "signed-package",
    "documentation": "https://docs.docker.com/ai/mcp-catalog-and-toolkit/mcp-gateway"
  },
  {
    "id": "aws",
    "name": "AWS",
    "category": "development",
    "setup": "remote",
    "documentation": "https://docs.aws.amazon.com/agent-toolkit/latest/userguide/oauth-authentication.html",
    "url": "https://aws-mcp.us-east-1.api.aws/mcp?oauth=initialize"
  },
  {
    "id": "azure",
    "name": "Azure",
    "category": "development",
    "setup": "signed-package",
    "documentation": "https://learn.microsoft.com/en-us/azure/developer/azure-mcp-server/"
  },
  {
        "id": "google-cloud",
    "name": "Google Cloud",
    "category": "development",
    "setup": "registered-oauth",
    "documentation": "https://docs.cloud.google.com/cloud-assist/use-gemini-cloud-assist-mcp",
    "url": "https://geminicloudassist.googleapis.com/mcp"
  },
  {
    "id": "sentry",
    "name": "Sentry",
    "category": "development",
    "setup": "remote",
    "documentation": "https://mcp.sentry.dev/",
    "url": "https://mcp.sentry.dev/mcp"
  },
  {
    "id": "context7",
    "name": "Context7",
    "category": "development",
    "setup": "remote",
    "documentation": "https://github.com/upstash/context7/blob/master/packages/mcp/README.md",
    "url": "https://mcp.context7.com/mcp/oauth"
  },
  {
    "id": "notion",
    "name": "Notion",
    "category": "work",
    "setup": "remote",
    "documentation": "https://developers.notion.com/docs/mcp",
    "url": "https://mcp.notion.com/mcp"
  },
  {
    "id": "jira",
    "name": "Jira",
    "category": "work",
    "setup": "remote",
    "documentation": "https://developer.atlassian.com/cloud/rovo-mcp/guides/getting-started/",
    "url": "https://mcp.atlassian.com/v2/mcp",
    "registryKey": "atlassian"
  },
  {
    "id": "confluence",
    "name": "Confluence",
    "category": "work",
    "setup": "remote",
    "documentation": "https://developer.atlassian.com/cloud/rovo-mcp/guides/getting-started/",
    "url": "https://mcp.atlassian.com/v2/mcp",
    "registryKey": "atlassian"
  },
  {
    "id": "linear",
    "name": "Linear",
    "category": "work",
    "setup": "remote",
    "documentation": "https://linear.app/docs/mcp",
    "url": "https://mcp.linear.app/mcp"
  },
    {
    "id": "trello",
    "name": "Trello",
    "category": "work",
    "setup": "api-adapter",
    "documentation": "https://developer.atlassian.com/cloud/trello/"
  },
  {
    "id": "notion",
    "name": "Notion",
    "category": "work",
    "setup": "api-adapter",
    "documentation": "https://developers.notion.com/"
  },
  {
    "id": "asana",
    "name": "Asana",
    "category": "work",
    "setup": "registered-oauth",
    "documentation": "https://developers.asana.com/docs/integrating-with-asanas-mcp-server",
    "url": "https://mcp.asana.com/v2/mcp"
  },
  {
    "id": "clickup",
    "name": "ClickUp",
    "category": "work",
    "setup": "remote",
    "documentation": "https://developer.clickup.com/docs/connect-an-ai-assistant-to-clickups-mcp-server",
    "url": "https://mcp.clickup.com/mcp"
  },
  {
    "id": "monday",
    "name": "Monday",
    "category": "work",
    "setup": "remote",
    "documentation": "https://developer.monday.com/api-reference/docs/integrate-with-monday-mcp",
    "url": "https://mcp.monday.com/mcp"
  },
  {
    "id": "slack",
    "name": "Slack",
    "category": "communication",
    "setup": "registered-oauth",
    "documentation": "https://docs.slack.dev/ai/slack-mcp-server/",
    "url": "https://mcp.slack.com/mcp"
  },
  {
    "id": "discord",
    "name": "Discord",
    "category": "communication",
    "setup": "api-adapter",
    "documentation": "https://discord.com/developers/docs/intro"
  },
  {
    "id": "telegram",
    "name": "Telegram",
    "category": "communication",
    "setup": "api-adapter",
    "documentation": "https://core.telegram.org/bots/api"
  },
  {
    "id": "teams",
    "name": "Microsoft Teams",
    "category": "communication",
    "setup": "api-adapter",
    "documentation": "https://learn.microsoft.com/en-us/microsoft-agent-365/tooling-servers-overview"
  },
  {
        "id": "zoom",
    "name": "Zoom",
    "category": "communication",
    "setup": "registered-oauth",
        "documentation": "https://developers.zoom.us/docs/mcp/servers/",
    "url": "https://zoom.us/mcp/meeting/streamable"
  },
  {
    "id": "zoom",
    "name": "Zoom",
    "category": "communication",
    "setup": "api-adapter",
    "documentation": "https://developers.zoom.us/docs/api/"
  },
  {
    "id": "blender",
    "name": "Blender",
    "category": "creative",
    "setup": "blender",
    "documentation": "https://www.blender.org/"
  },
  {
    "id": "figma",
    "name": "Figma",
    "category": "creative",
    "setup": "approved-client",
        "documentation": "https://developers.figma.com/docs/figma-mcp-server/remote-server-installation/",
    "url": "https://mcp.figma.com/mcp"
  },
  {
    "id": "figma",
    "name": "Figma",
    "category": "creative",
    "setup": "api-adapter",
    "documentation": "https://developers.figma.com/docs/rest-api/"
  },
  {
    "id": "canva",
    "name": "Canva",
    "category": "creative",
    "setup": "registered-oauth",
                "documentation": "https://www.canva.dev/docs/apps/mcp/access/",
    "url": "https://mcp.canva.com/mcp"
  },
    {
    "id": "canva",
    "name": "Canva",
    "category": "creative",
    "setup": "api-adapter",
    "documentation": "https://www.canva.dev/docs/apps/rest-apis/"
  },
  {
    "id": "shopify",
    "name": "Shopify",
    "category": "business",
    "setup": "api-adapter",
    "documentation": "https://shopify.dev/docs/api/admin-graphql"
  },
  {
    "id": "photoshop",
    "name": "Photoshop",
    "category": "creative",
    "setup": "signed-package",
    "documentation": "https://developer.adobe.com/"
  },
  {
    "id": "illustrator",
    "name": "Illustrator",
    "category": "creative",
    "setup": "signed-package",
    "documentation": "https://developer.adobe.com/"
  },
  {
    "id": "premiere-pro",
    "name": "Premiere Pro",
    "category": "creative",
    "setup": "signed-package",
    "documentation": "https://developer.adobe.com/"
  },
  {
    "id": "unity",
    "name": "Unity",
    "category": "creative",
    "setup": "signed-package",
    "documentation": "https://docs.unity3d.com/"
  },
  {
    "id": "unreal-engine",
    "name": "Unreal Engine",
    "category": "creative",
    "setup": "signed-package",
    "documentation": "https://dev.epicgames.com/documentation/en-us/unreal-engine/"
  },
  {
    "id": "autocad",
    "name": "AutoCAD",
    "category": "creative",
    "setup": "signed-package",
    "documentation": "https://aps.autodesk.com/"
  },
  {
    "id": "miro",
    "name": "Miro",
    "category": "creative",
    "setup": "remote",
    "documentation": "https://help.miro.com/hc/en-us/articles/31625301583890-How-to-enable-Miro-s-MCP-Server-user-guide",
    "url": "https://mcp.miro.com/"
  },
  {
    "id": "n8n",
    "name": "n8n",
    "category": "business",
    "setup": "instance",
    "documentation": "https://docs.n8n.io/"
  },
  {
        "id": "zapier",
    "name": "Zapier",
    "category": "business",
    "setup": "remote",
    "documentation": "https://github.com/zapier/mcp",
    "url": "https://mcp.zapier.com/api/v1/connect"
  },
  {
    "id": "stripe",
    "name": "Stripe",
    "category": "business",
    "setup": "remote",
    "documentation": "https://github.com/mcp/com.stripe/mcp",
    "url": "https://mcp.stripe.com"
  },
  {
    "id": "shopify",
    "name": "Shopify",
    "category": "business",
    "setup": "api-adapter",
    "documentation": "https://shopify.dev/docs/api/shopify-mcp"
  },
  {
    "id": "hubspot",
    "name": "HubSpot",
    "category": "business",
    "setup": "registered-oauth",
    "documentation": "https://developers.hubspot.com/ai-tools/mcp",
    "url": "https://mcp.hubspot.com"
  }
]);
// Product priority only; never turns discovery metadata into an authorized integration.
export const CONNECTOR_PRIORITY = ['gmail','google-drive','google-calendar','google-contacts','google-sheets','slack','asana','hubspot','trello','telegram','discord','outlook','onedrive','dropbox','notion','zoom','figma','canva','shopify'] as const;
const priorityIndex = new Map<string,number>(CONNECTOR_PRIORITY.map((id,index)=>[id,index]));
export const connectorPriority = (id:string):number => priorityIndex.get(id) ?? CONNECTOR_PRIORITY.length;
export function isRemoteConnectorPreset(preset:ConnectorPreset): preset is ConnectorPreset & {setup:'remote';url:string} {
  return preset.setup==='remote' && typeof preset.url==='string';
}
const GOOGLE_WORKSPACE_READ_SCOPES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  'https://drivemcp.googleapis.com/mcp/v1': ['https://www.googleapis.com/auth/drive.readonly'],
  'https://gmailmcp.googleapis.com/mcp/v1': ['https://www.googleapis.com/auth/gmail.readonly'],
  'https://calendarmcp.googleapis.com/mcp/v1': ['https://www.googleapis.com/auth/calendar.calendarlist.readonly', 'https://www.googleapis.com/auth/calendar.events.readonly', 'https://www.googleapis.com/auth/calendar.events.freebusy'],
  'https://people.googleapis.com/mcp/v1': ['https://www.googleapis.com/auth/contacts.readonly','https://www.googleapis.com/auth/userinfo.profile'],
  'https://sheetsmcp.googleapis.com/mcp/v1': ['https://www.googleapis.com/auth/drive.readonly', 'https://www.googleapis.com/auth/spreadsheets.readonly'],
});
export const googleWorkspaceReadScopes = (url: string): readonly string[] | undefined =>
  Object.hasOwn(GOOGLE_WORKSPACE_READ_SCOPES, url) ? GOOGLE_WORKSPACE_READ_SCOPES[url] : undefined;
export type GoogleWorkspaceAccess = 'read' | 'manage';
const GOOGLE_WORKSPACE_MANAGE_SCOPES:Readonly<Record<string,readonly string[]>>=Object.freeze({
  'https://gmailmcp.googleapis.com/mcp/v1':['https://www.googleapis.com/auth/gmail.modify','https://www.googleapis.com/auth/gmail.settings.basic','https://www.googleapis.com/auth/gmail.send','https://www.googleapis.com/auth/gmail.compose'],
  'https://drivemcp.googleapis.com/mcp/v1':['https://www.googleapis.com/auth/drive'],
  'https://calendarmcp.googleapis.com/mcp/v1':['https://www.googleapis.com/auth/calendar.events','https://www.googleapis.com/auth/calendar.readonly'],
  'https://sheetsmcp.googleapis.com/mcp/v1':['https://www.googleapis.com/auth/spreadsheets','https://www.googleapis.com/auth/drive.readonly'],
});
export const googleWorkspaceScopes=(url:string,access:GoogleWorkspaceAccess='read'):readonly string[]|undefined=>{
  if(access==='read')return googleWorkspaceReadScopes(url);
  if(access!=='manage')return undefined;
  return Object.hasOwn(GOOGLE_WORKSPACE_MANAGE_SCOPES,url)?GOOGLE_WORKSPACE_MANAGE_SCOPES[url]:undefined;
};
export type GoogleWorkspaceClient = { clientId: string; clientSecret: string; access?:GoogleWorkspaceAccess };
export function canConfigureConnector(preset: ConnectorPreset): preset is ConnectorPreset & { url: string } {
    // A documented HTTPS endpoint can be attempted via discovery; actual authorization and live probe are still required. Approved-client, instance and package routes have separate prerequisites.
  return (preset.setup==='remote'||preset.setup==='registered-oauth') && typeof preset.url==='string' && preset.url.startsWith('https://');
}
export const REMOTE_CONNECTOR_PRESETS = CONNECTOR_CATALOG.filter(isRemoteConnectorPreset);
export const connectorRegistryName = (preset:ConnectorPreset):string => 'connector-' + (preset.registryKey ?? preset.id);
