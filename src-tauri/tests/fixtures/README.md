The embedding fixtures are generated silence (0.05 seconds, 8 kHz mono), with a title tag so the existing writers can update metadata. No user audio is included. Tests copy them into a temporary directory before writing.

Generated with FFmpeg using `-f lavfi -i anullsrc=r=8000:cl=mono -t 0.05 -metadata title=Fixture`, and `-c:a libmp3lame` or `-c:a flac`.

The player fixtures are 1 second of generated silence:

- `zero-sample-rate-96k.m4a`: 96 kHz stereo AAC written by FFmpeg 6.1 (`-f lavfi -i anullsrc=r=96000:cl=stereo -t 1 -c:a aac -metadata title=Fixture`). The MP4 sample entry can't hold rates above 65535 Hz, so FFmpeg 7.1 and older store 0 there. This is the file shape from #412.
- `halved-sample-rate-96k.m4a`: the same command with FFmpeg 8 or newer, which stores 48000 instead.
- `unknown-length.flac`: 8 kHz mono FLAC encoded to a pipe (`-f lavfi -i anullsrc=r=8000:cl=mono -t 1 -c:a flac -metadata title=Fixture -f flac -`), so STREAMINFO has 0 total samples.
