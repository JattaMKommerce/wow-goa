<?php
        if ($action === 'verify_booking_payment' || $action === 'confirm_booking') {
            $booking_id = $payload['booking_id'] ?? null;
            $vendor_id = $payload['vendor_id'] ?? null;
            if (!$booking_id) {
                http_response_code(400);
                echo json_encode(["success" => false, "error" => "Missing booking ID."]);
                exit;
            }
            $res = BookingService::confirmBookingAndDeductPlatformFee($pdo, $booking_id, $vendor_id);
            if (!$res['success']) {
                http_response_code(400);
                echo json_encode($res);
                exit;
            }
            echo json_encode($res);
            exit;

        } elseif ($action === 'reject_booking_payment') {
            $booking_id = $payload['booking_id'];
            $vendor_id = $payload['vendor_id'];
            $stmt = $pdo->prepare("UPDATE bookings SET status = 'Payment Rejected', payment_verification_status = 'Rejected', payment_status = 'Rejected' WHERE id = ?");
            $stmt->execute([$booking_id]);
            echo json_encode(["success" => true, "message" => "Payment rejected successfully."]);
            exit;

        } elseif ($action === 'request_settlement') {
            $vendor_id = $payload['vendor_id'];
            $amount = $payload['amount'];
            $bank_details = $payload['bank_details'];
            $admin_id = $tenant_id;
            
            // Check wallet balance (for payouts, vendor needs positive balance? Wait, if they receive payments directly, they owe the admin commission. If admin receives payments, admin owes vendor. We assume vendor receives payment, hence negative balance means they owe admin. If vendor requests settlement, it means admin collected payment. Let's assume vendor wants to withdraw positive balance.)
            $stmt = $pdo->prepare("SELECT balance FROM wallets WHERE vendor_id = ?");
            $stmt->execute([$vendor_id]);
            $wallet = $stmt->fetch(PDO::FETCH_ASSOC);
            if (!$wallet || $wallet['balance'] < $amount) {
                throw new Exception("Insufficient wallet balance for settlement.");
            }
            
            // Part 1.2: portable - PHP times instead of MySQL-only NOW(); settlements.id is an auto number in the real
            // table (the old code wrote a text id into it and failed); the three writes are one transaction.
            require_once __DIR__ . '/db_portable.php';
            wgDbEnsureColumns($pdo, 'settlements', ['updated_at' => 'DATETIME DEFAULT NULL']); // real tables were made without it
            $nowTs = wgDbNow();
            $pdo->beginTransaction();
            try {
                $stmt = $pdo->prepare("INSERT INTO settlements (vendor_id, admin_id, amount, status, bank_details, created_at, updated_at) VALUES (?, ?, ?, 'pending', ?, ?, ?)");
                $stmt->execute([$vendor_id, $admin_id, $amount, $bank_details, $nowTs, $nowTs]);
                $settle_id = (string)$pdo->lastInsertId();

                // Deduct requested amount from wallet to prevent double withdrawal
                $new_balance = $wallet['balance'] - $amount;
                $stmt = $pdo->prepare("UPDATE wallets SET balance = ?, updated_at = ? WHERE vendor_id = ?");
                $stmt->execute([$new_balance, $nowTs, $vendor_id]);

                // Log Txn
                $trans_id = uniqid('txn_');
                $stmt = $pdo->prepare("INSERT INTO wallet_transactions (id, wallet_id, admin_id, amount, type, description, reference_id, created_at) VALUES (?, ?, ?, ?, 'debit', 'Settlement requested', ?, ?)");
                $stmt->execute([$trans_id, $wallet['id'], $admin_id, $amount, $settle_id, $nowTs]);
                $pdo->commit();
            } catch (Throwable $e) {
                if ($pdo->inTransaction()) $pdo->rollBack();
                throw $e;
            }
            
            echo json_encode(["success" => true, "message" => "Settlement requested successfully."]);
            exit;

        } elseif ($action === 'approve_settlement') {
            $settle_id = $payload['settle_id'];
            require_once __DIR__ . '/db_portable.php';
            wgDbEnsureColumns($pdo, 'settlements', ['updated_at' => 'DATETIME DEFAULT NULL']);
            $stmt = $pdo->prepare("UPDATE settlements SET status = 'completed', updated_at = ? WHERE id = ?"); // Part 1.2: PHP time, not NOW()
            $stmt->execute([wgDbNow(), $settle_id]);
            echo json_encode(["success" => true, "message" => "Settlement approved."]);
            exit;

        } elseif ($action === 'top_up_wallet') {
            $vendor_id = $payload['vendor_id'];
            $amount = $payload['amount'];
            
            $stmt = $pdo->prepare("SELECT * FROM wallets WHERE vendor_id = ?");
            $stmt->execute([$vendor_id]);
            $wallet = $stmt->fetch(PDO::FETCH_ASSOC);
            // NOTE (Part 1.2): not reached - api.php answers top_up_wallet first. Kept portable anyway
            // (PHP times instead of NOW(); wallets.id is an auto number, so no text id is written).
            require_once __DIR__ . '/db_portable.php';
            $nowTs = wgDbNow();
            if (!$wallet) {
                $stmt = $pdo->prepare("INSERT INTO wallets (vendor_id, admin_id, balance, updated_at) VALUES (?, ?, 0, ?)");
                $stmt->execute([$vendor_id, 'admin', $nowTs]);
                $wallet = ['id' => (string)$pdo->lastInsertId(), 'balance' => 0.00];
            }
            
            $new_balance = $wallet['balance'] + $amount;
            $stmt = $pdo->prepare("UPDATE wallets SET balance = ?, updated_at = ? WHERE vendor_id = ?");
            $stmt->execute([$new_balance, $nowTs, $vendor_id]);
            
            $trans_id = uniqid('txn_');
            $stmt = $pdo->prepare("INSERT INTO wallet_transactions (id, wallet_id, admin_id, amount, type, description, reference_id, created_at) VALUES (?, ?, ?, ?, 'credit', 'Manual Wallet Top Up', ?, ?)");
            $stmt->execute([$trans_id, $wallet['id'], 'admin', $amount, 'topup', $nowTs]);
            
            echo json_encode(["success" => true, "message" => "Wallet topped up successfully."]);
            exit;
        } else {
            http_response_code(404);
            echo json_encode(["error" => "Action not found.", "received" => $action, "payload_action" => $payload['action'] ?? 'missing', "raw" => $raw_input]);
        }
?>
