"""Whose data the device keeps: only what it collects as a device it has confirmed (DETECTION.md, section 5).

  credentials.py   the account in the credentials file, and the binding (account + environment) data belongs to
  seal.py          the confirmed identity, kept on the SD card: a device id and the fingerprint of its binding
  wipe.py          deletes everything collected, as whole files
  tenure.py        one run as one identity: what ends it
  confirmation.py  gets an identity confirmed by the platform
  watch.py         notices a changed credentials file
"""
