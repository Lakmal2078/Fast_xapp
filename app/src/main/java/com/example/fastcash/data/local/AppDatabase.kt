package com.example.fastcash.data.local

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.TypeConverters
import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase
import com.example.fastcash.data.model.AgentAccountEntity
import com.example.fastcash.data.model.AppSettingsEntity
import com.example.fastcash.data.model.NotificationEntity
import com.example.fastcash.data.model.ReconRowEntity
import com.example.fastcash.data.model.Transaction
import com.example.fastcash.data.model.TransactionHistoryEntity
import com.example.fastcash.data.model.UserProfileEntity

@Database(
    entities = [
        Transaction::class,
        TransactionHistoryEntity::class,
        NotificationEntity::class,
        UserProfileEntity::class,
        AppSettingsEntity::class,
        AgentAccountEntity::class,
        ReconRowEntity::class
    ],
    version = 2,
    exportSchema = false
)
@TypeConverters(Converters::class)
abstract class AppDatabase : RoomDatabase() {
    abstract fun transactionDao(): TransactionDao
    abstract fun transactionHistoryDao(): TransactionHistoryDao
    abstract fun notificationDao(): NotificationDao
    abstract fun settingsDao(): SettingsDao

    companion object {
        val MIGRATION_1_2 = object : Migration(1, 2) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL(
                    """
                    CREATE TABLE IF NOT EXISTS `transaction_history` (
                        `id` INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
                        `userId` TEXT NOT NULL,
                        `reference` TEXT NOT NULL,
                        `type` TEXT NOT NULL,
                        `status` TEXT NOT NULL,
                        `amount` INTEGER NOT NULL,
                        `playerId` TEXT NOT NULL,
                        `paymentMethod` TEXT NOT NULL,
                        `agentAccountLabel` TEXT,
                        `agentAccountNumber` TEXT,
                        `bank` TEXT,
                        `accountNumber` TEXT,
                        `accountName` TEXT,
                        `receiptRef` TEXT,
                        `agentNote` TEXT,
                        `rejectionReason` TEXT,
                        `createdAtMillis` INTEGER NOT NULL,
                        `updatedAtMillis` INTEGER NOT NULL,
                        `syncedAtMillis` INTEGER NOT NULL
                    )
                    """.trimIndent()
                )
                db.execSQL(
                    "CREATE UNIQUE INDEX IF NOT EXISTS `index_transaction_history_reference` ON `transaction_history` (`reference`)"
                )
                db.execSQL(
                    "CREATE INDEX IF NOT EXISTS `index_transaction_history_userId_createdAtMillis` ON `transaction_history` (`userId`, `createdAtMillis`)"
                )
                db.execSQL(
                    "CREATE INDEX IF NOT EXISTS `index_transaction_history_status` ON `transaction_history` (`status`)"
                )
                db.execSQL(
                    "CREATE INDEX IF NOT EXISTS `index_transaction_history_type` ON `transaction_history` (`type`)"
                )
            }
        }

        fun open(context: Context, accountScope: String): AppDatabase =
            Room.databaseBuilder(
                context.applicationContext,
                AppDatabase::class.java,
                "fast_cash_customer_$accountScope"
            )
                .addMigrations(MIGRATION_1_2)
                .build()
    }
}
