# Use Easyvisor at your own risk

Easyvisor asks everyone to accept this before it opens the first time.

- **It can do real damage.** Easyvisor makes changes with all the rights of your Proxmox VE account. A mistake or a fault
  can stop guests, erase disks and backups, or cut a node off from the network.
- **You are responsible for what you do with it.** Keep backups that you have tested, and try it first on a system you can
  afford to lose.
- **There is no warranty.** Easyvisor is provided as it is, without any promise that it works, is free of faults or suits
  your purpose.
- **Nobody is liable for damage.** As far as the law allows, its authors and contributors don't answer for lost data,
  downtime, costs or any other damage from using it or not being able to use it.
- **It isn't from Proxmox.** Easyvisor is an independent project, and Proxmox gives no support for it.

This is a summary in plain words. The full terms are in sections 15 to 17 of the [license](LICENSE), and they apply whether
or not anyone has pressed Accept. Nothing here takes away a right that the license gives you.

The same text is in `client/src/app/RiskDialog.svelte`. When it changes enough to be read again, raise `RISK` in
`client/src/lib/risk.ts`, and Easyvisor asks again.
