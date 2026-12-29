-- Add a flag that records how an account uses the app, to find faults in real use
IF COL_LENGTH('dbo.users', 'is_debug_recording') IS NULL
BEGIN
    ALTER TABLE dbo.users ADD is_debug_recording BIT NOT NULL -- Determines if the account's use of the app is recorded. 0 = not recorded, 1 = recorded
        CONSTRAINT DF_users_is_debug_recording DEFAULT 0;
END
