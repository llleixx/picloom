# External Integrations

## Connect an AI client {#mcp}

1. [Enable MCP](../operations/deploy.md#mcp) on the server. Use the site’s management domain, such as `https://pic.example.com`.
2. [Create a token](./access.md#api-tokens) in **Library → API Tokens**. Grant **Read** for image search or **Themes** to change the theme. For full site management, sign in as Owner and select **Manage the site**.
3. Choose **Streamable HTTP** in a client that supports custom headers. Set the URL to `https://pic.example.com/api/mcp`. Set `Authorization: Bearer <TOKEN>` in the client’s credential settings, replacing `<TOKEN>` with the token. Clients that require browser OAuth cannot connect directly.

Try “Give me Markdown links for my five latest images.” The available [tools](../reference/mcp-tools.md) depend on the token. Check its grants if the list is empty. For a 404, check that MCP is enabled. A 401 indicates missing or invalid credentials. For a 403, check the proxy’s Host and Origin headers.

A token lets the client act on your behalf. Ask to see a sample to stop at the preview. Applying a conversion to the batch can replace originals. External processing sends images to a provider and may incur charges. To upgrade a plugin, install the target version and migrate the selected configurations. When switching themes, specify any settings to carry over. Each version stores its own configuration.

Use [PicGo](#picgo) or the upload API for local images. The remote MCP server cannot read files on your computer.

## Prepare a Token and Profile ID

1. In **Library → API Tokens**, [create a token](./access.md#api-tokens), select **Upload** (`files:upload`), and allow the target upload profile.
2. If you want to target a specific upload profile, open **… → Copy ID** on that profile in **Configuration → Upload Profiles** (or query it via the [HTTP API](../reference/http-api.md#upload-an-image)). You can omit `profileId` when a usable [default upload profile](./profiles.md#set-default-upload-profiles) is set.

The examples below use `YOUR_API_TOKEN` and `YOUR_PROFILE_ID` for these values.

## ShareX

1. Save the following as `Picloom.sxcu`, replacing the site URL, token, and profile ID (set `"Arguments": {}` if omitting `profileId`):

```json
{
  "Name": "Picloom",
  "DestinationType": "ImageUploader",
  "RequestMethod": "POST",
  "RequestURL": "https://pic.example.com/api/files",
  "Headers": {
    "Authorization": "Bearer YOUR_API_TOKEN"
  },
  "Body": "MultipartFormData",
  "Arguments": {
    "profileId": "YOUR_PROFILE_ID"
  },
  "FileFormName": "file",
  "URL": "{json:url}",
  "ErrorMessage": "{json:error.message}"
}
```

2. Double-click the file to import it into ShareX, choose **Custom image uploader** under **Destinations → Image uploader**, and select `Picloom` in **Custom uploader settings**.
3. Enable **After capture tasks → Upload image to host** and **After upload tasks → Copy URL to clipboard**. See the [ShareX Custom Uploader documentation](https://getsharex.com/docs/custom-uploader) for additional syntax.

## PicGo

1. In PicGo **Plugin Settings**, search `@picloom/picgo-plugin-picloom` and install it (or run `picgo install @picloom/picgo-plugin-picloom`; see the [Picloom PicGo plugin README](https://github.com/llleixx/picgo-plugin-picloom) for Node-free manual installation and optional fields), then open **PicBed Settings → Picloom**.
2. Fill in the fields below and set it as the default uploader (large files use chunked uploads automatically; you can also switch upload profiles or test the connection from the `picloom` menu in **Plugin Settings**):

| Field                           | Value                                                                       |
| ------------------------------- | --------------------------------------------------------------------------- |
| Server URL (`serverUrl`)        | `https://pic.example.com` (replace with your site root URL, without `/api`) |
| API Token (`token`)             | `YOUR_API_TOKEN` (leave blank only when using guest uploads)                |
| Upload Profile ID (`profileId`) | `YOUR_PROFILE_ID` (leave blank to use your default upload profile)          |
