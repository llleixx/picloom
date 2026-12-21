# External Integrations

## Prepare a Token and Profile ID

1. In **Library → Upload Tokens**, [create a token](./access.md#upload-tokens) with the target upload profile included in its upload access.
2. If you want to target a specific upload profile, open **… → Copy ID** on that profile in **Configuration → Upload Profiles** (or query it via the [HTTP API](../reference/http-api.md#upload-an-image)). You can omit `profileId` when a usable [default upload profile](./profiles.md#set-default-upload-profiles) is set.

The examples below use `YOUR_UPLOAD_TOKEN` and `YOUR_PROFILE_ID` for these values.

## ShareX

1. Save the following as `Picloom.sxcu`, replacing the site URL, token, and profile ID (set `"Arguments": {}` if omitting `profileId`):

```json
{
  "Name": "Picloom",
  "DestinationType": "ImageUploader",
  "RequestMethod": "POST",
  "RequestURL": "https://pic.example.com/api/files",
  "Headers": {
    "Authorization": "Bearer YOUR_UPLOAD_TOKEN"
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
| Upload Token (`token`)          | `YOUR_UPLOAD_TOKEN` (leave blank only when using guest uploads)             |
| Upload Profile ID (`profileId`) | `YOUR_PROFILE_ID` (leave blank to use your default upload profile)          |
