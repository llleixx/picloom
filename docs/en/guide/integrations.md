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

1. Install the [web-uploader plugin](https://github.com/yuki-xin/picgo-plugin-web-uploader) in PicGo and open **Custom Web Image Uploader**.
2. Fill in the fields below and set it as the default uploader (leave `customBody` blank to use your default upload profile):

| Field | Value |
| --- | --- |
| API URL (`url`) | `https://pic.example.com/api/files` (replace with your site URL) |
| POST param (`paramName`) | `file` |
| JSON path (`jsonPath`) | `url` |
| Custom headers (`customHeader`) | `{"Authorization":"Bearer YOUR_UPLOAD_TOKEN"}` |
| Custom body (`customBody`) | `{"profileId":"YOUR_PROFILE_ID"}` |
