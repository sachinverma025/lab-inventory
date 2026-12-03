@echo off
rem Same as Start_Lab_Inventory.bat, but other PCs and phones on the same
rem Wi-Fi / LAN can open the app too, using this PC's IP address.
call "%~dp0Start_Lab_Inventory.bat" lan
