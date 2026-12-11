"use client"

import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { listRecentPaidOrders, reprintRecentPaidOrder, type PosReprintContext } from "../actions"

type RecentOrder = Extract<Awaited<ReturnType<typeof listRecentPaidOrders>>, { success: true }>["orders"][number]

export function RecentOrdersDialog({ eventId, posDeviceId, cashSessionId, onClose }: PosReprintContext & { onClose: () => void }) {
    const [orders, setOrders] = useState<RecentOrder[]>([])
    const [selected, setSelected] = useState<RecentOrder>()
    const [busy, setBusy] = useState(false)
    const [message, setMessage] = useState("Caricamento ordini…")

    useEffect(() => {
        let active = true
        listRecentPaidOrders({ eventId, posDeviceId, cashSessionId }).then(result => {
            if (!active) return
            if (!result.success) return setMessage(result.error)
            setOrders(result.orders)
            setMessage(result.orders.length ? "" : "Nessun ordine pagato in questa sessione.")
        }).catch(() => {
            if (active) setMessage("Impossibile recuperare gli ultimi ordini.")
        })
        return () => { active = false }
    }, [eventId, posDeviceId, cashSessionId])

    async function confirmReprint() {
        if (!selected || busy) return
        setBusy(true)
        try {
            const result = await reprintRecentPaidOrder({ eventId, posDeviceId, cashSessionId, orderId: selected.id })
            setMessage(result.success ? `Ordine #${selected.code} inviato alla stampante di cassa.` : result.error)
        } catch {
            setMessage("Esito incerto. Verifica la stampa prima di riprovare.")
        } finally {
            setBusy(false)
            setSelected(undefined)
        }
    }

    return (
        <Dialog open onOpenChange={open => { if (!open && !busy) onClose() }}>
            <DialogContent className="max-h-[90dvh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>Ristampa ultimi ordini</DialogTitle>
                    <DialogDescription>Solo copie cassa e cliente. Nessuna stampa verrà inviata ai reparti.</DialogDescription>
                </DialogHeader>
                {selected ? <>
                    <p>Confermi la ristampa dell’ordine <strong>#{selected.code}</strong>?</p>
                    <div className="flex justify-end gap-2">
                        <Button variant="outline" disabled={busy} onClick={() => setSelected(undefined)}>Annulla</Button>
                        <Button disabled={busy} onClick={confirmReprint}>{busy ? "Invio…" : "Conferma ristampa"}</Button>
                    </div>
                </> : orders.map(order => (
                    <div key={order.id} className="flex items-center gap-3 border-b pb-3">
                        <div className="min-w-0 flex-1">
                            <strong>#{order.code}</strong>{" "}
                            <span className="text-sm text-slate-600">{new Date(order.paidAt).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" })}</span>
                            <p className="truncate text-sm">{order.customer}</p>
                        </div>
                        <strong>{order.total.toLocaleString("it-IT", { style: "currency", currency: "EUR" })}</strong>
                        <Button aria-label={`Stampa ordine #${order.code}`} onClick={() => { setMessage(""); setSelected(order) }}>Stampa</Button>
                    </div>
                ))}
                {message && <p role="status" className="text-sm font-semibold">{message}</p>}
            </DialogContent>
        </Dialog>
    )
}
