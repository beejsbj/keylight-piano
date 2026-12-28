Checking Airwave on an Apple silicon Mac
========================================

Keylight 1.4 includes the tracking helper in the regular Apple silicon
app. The optional Airwave Test 4 app uses a separate settings folder,
shared with Tests 2 and 3. Calibrate in the app you intend to use.

Getting connected
-----------------

1. Use an M1 or newer Mac with the macOS version required by both
   Keylight and ROLI Airwave Control. Quit any other copy of Keylight.
   Open Keylight from Applications. Leave system protections enabled.

2. Connect the piano and Airwave by USB. Disconnect other hand sensors.
   Check the hands in ROLI Airwave Control. You do not need a separate
   Ultraleap installation. Select your piano in Keylight, then open
   Settings and search for Airwave. Press Connect. Look for Receiving
   fingertips and ROLI Airwave Control. If stuck, see the steps below.

Comparing two keys with three
-----------------------------

1. Keep the piano and sensor still. Rest the same right index finger
   near the centre of each key, the same distance from its front edge.
   Raise your other fingers. Use Calibrate keys even if it says Set.
   On the 49-key piano, press C3, then C7. Lift your finger straight up
   about 5 cm above C7 and hold it steady until you see Set. Follow
   the actual low and high notes if your keyboard is transposed.

2. Stay in Settings. Play C3, C4, C5, C6, C7 in order, one at a time.
   Repeat the row three times. If you have time, also try a black key
   on each side of C5. The note name tells you what you played. Only
   a green "Right index matched" counts as a match. "Missed" means
   the fingers did not line up. "Unclear" means there was too little
   reliable evidence. Note the direction and approximate offset for
   each C. These estimates have not been checked against a ruler.

3. Choose Export test report. Save it as before.txt and wait for it
   to finish. Changing calibration clears the key-check counts.

4. Choose Add middle key. Press the white key named in the prompt
   (C5 between C3 and C7). Lift your finger straight up about 5 cm.
   Wait for the prompt to press C5 again, then press in the same spot.
   Look for Set, 3 keys. If the readings differ, repeat both presses.
   Cancel calibration keeps your previous measurements.

5. Repeat exactly the same notes as in step 2. Compare C4 and C6 as
   well as C5 and the ends. Export again and save as after.txt.
   If a group is worse, choose Use 2 keys to undo the correction.
   Redo middle key lets you measure again. Reset checks clears the
   counters without changing your calibration.

If the middle still drifts
--------------------------

1. With the sensor and keyboard in the same position, choose Walk the
   keys. This experimental option needs at least 20 white keys between
   the measured ends, including the end keys. It works with either the
   two-key or the three-key calibration.

2. Use your right index finger. Play the highlighted white keys one
   by one, holding each steady until the prompt changes. Lift between
   keys. C3 to C7 has 29 white keys. Follow the prompts if a reading
   needs another try. You can skip a difficult key during this part.

3. Play the 12 check notes, including the black keys. Keylight held
   these notes out of the correction so you can test it on fresh
   presses. It keeps your earlier calibration unless the new one passes
   the checks. If it says Not saved, check storage before closing.

4. Repeat C3, C4, C5, C6 and C7 as before, plus a few black keys.
   If a section feels worse, choose Undo walk. Restore walk lets you
   compare again during this session. A good result here measures
   position across the piano. Test actual fingering separately.

5. Export the report again as walk.txt. Review each report before
   sharing. Include the approximate offsets for each C you checked
   and any steps you needed after a reboot. Reports contain counts,
   tracking software and system install locations. They omit raw
   fingertip positions, video, home paths, songs and device IDs.
   Nothing is sent automatically.

After a restart
---------------

- If the service is missing or there is no device, look in Activity
  Monitor for libtrack_server and com.roli.airwave.service. A running
  Ultraleap service can hold the camera even when it lists no devices.
  Stop the separate tracker in its own controls if it is in the way.
  Leave the Airwave camera driver enabled.
- Check General > Login Items & Extensions in System Settings. Allow
  the ROLI background item if listed. Reopen Airwave Control and check
  the driver. Its window alone does not confirm the service is running.
- Press Check again. This restarts only Keylight's helper. If your
  usual manual steps are still needed, please tell us exactly how you
  stop and start each service. Omit account names and private paths.
  Export a report while the problem is visible if possible.

ROLI's camera driver instructions
https://support.roli.com/en/support/solutions/articles/36000583848-activating-the-camera-driver-for-airwave-mac-os-
